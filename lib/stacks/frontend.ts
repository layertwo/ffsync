import {Construct} from "constructs";
import * as path from "path";

import {Duration, RemovalPolicy, Stack, StackProps} from "aws-cdk-lib";
import {ICertificate} from "aws-cdk-lib/aws-certificatemanager";
import {
    Function as CfFunction,
    Distribution,
    FunctionCode,
    FunctionEventType,
    HeadersFrameOption,
    HeadersReferrerPolicy,
    ResponseHeadersPolicy,
    ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import {S3BucketOrigin} from "aws-cdk-lib/aws-cloudfront-origins";
import {
    HostedZone,
    IHostedZone,
    RecordSet,
    RecordTarget,
    RecordType,
} from "aws-cdk-lib/aws-route53";
import {CloudFrontTarget} from "aws-cdk-lib/aws-route53-targets";
import {Bucket} from "aws-cdk-lib/aws-s3";
import {BucketDeployment, Source} from "aws-cdk-lib/aws-s3-deployment";
import {IStringParameter} from "aws-cdk-lib/aws-ssm";

import {BASE_DOMAIN, HOSTED_ZONE_ID, StageType} from "../config";

export interface FrontendStackProps extends StackProps {
    stageType: StageType;
    authApiDomain: string;
    tokenApiDomain: string;
    profileApiDomain: string;
    channelApiDomain: string;
    oidcProviderUrl: IStringParameter;
    clientId: IStringParameter;
    domainName: string;
    certificate: ICertificate;
}

export class FrontendStack extends Stack {
    private readonly props: FrontendStackProps;

    private readonly hostedZone: IHostedZone;
    private readonly bucket: Bucket;
    public readonly distribution: Distribution;
    public readonly wellKnownFunction: CfFunction;

    constructor(scope: Construct, id: string, props: FrontendStackProps) {
        super(scope, id, props);
        this.props = props;

        this.hostedZone = HostedZone.fromHostedZoneAttributes(this, "HostedZone", {
            hostedZoneId: HOSTED_ZONE_ID,
            zoneName: BASE_DOMAIN,
        });
        this.bucket = this.buildBucket();
        this.wellKnownFunction = this.buildWellKnownFunction();

        this.distribution = this.buildDistribution();
    }

    private buildBucket(): Bucket {
        return new Bucket(this, "FrontendBucket", {
            bucketName: `ffsync-frontend-${this.props.stageType.toLowerCase()}`,
            removalPolicy: RemovalPolicy.DESTROY,
            autoDeleteObjects: true,
            // layertwoDefaults() versions the bucket; deploys prune objects, so old
            // versions would otherwise accumulate forever.
            lifecycleRules: [
                {
                    noncurrentVersionExpiration: Duration.days(30),
                    expiredObjectDeleteMarker: true,
                },
            ],
        });
    }

    private buildWellKnownFunction(): CfFunction {
        const configJson = JSON.stringify({
            auth_server_base_url: `https://${this.props.authApiDomain}`,
            oauth_server_base_url: `https://${this.props.authApiDomain}`,
            profile_server_base_url: `https://${this.props.profileApiDomain}`,
            sync_tokenserver_base_url: `https://${this.props.tokenApiDomain}`,
            content_url: `https://${this.props.domainName}`,
            pairing_server_base_uri: `wss://${this.props.channelApiDomain}`,
        });

        return new CfFunction(this, "WellKnownFunction", {
            code: FunctionCode.fromInline(
                [
                    "function handler(event) {",
                    "  if (event.request.uri === '/.well-known/fxa-client-configuration') {",
                    "    return {",
                    "      statusCode: 200,",
                    "      statusDescription: 'OK',",
                    "      headers: {",
                    "        'content-type': { value: 'application/json' },",
                    "        'cache-control': { value: 'public, max-age=3600' }",
                    "      },",
                    `      body: '${configJson}'`,
                    "    };",
                    "  }",
                    "  return event.request;",
                    "}",
                ].join("\n"),
            ),
        });
    }

    private buildDistribution(): Distribution {
        const securityHeaders = new ResponseHeadersPolicy(this, "SecurityHeaders", {
            securityHeadersBehavior: {
                contentTypeOptions: {override: true},
                frameOptions: {frameOption: HeadersFrameOption.DENY, override: true},
                referrerPolicy: {
                    referrerPolicy: HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
                    override: true,
                },
                strictTransportSecurity: {
                    accessControlMaxAge: Duration.days(365),
                    includeSubdomains: true,
                    override: true,
                },
            },
        });

        const distribution = new Distribution(this, "Distribution", {
            defaultBehavior: {
                origin: S3BucketOrigin.withOriginAccessControl(this.bucket),
                viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
                responseHeadersPolicy: securityHeaders,
                functionAssociations: [
                    {
                        function: this.wellKnownFunction,
                        eventType: FunctionEventType.VIEWER_REQUEST,
                    },
                ],
            },
            domainNames: [this.props.domainName],
            certificate: this.props.certificate,
            defaultRootObject: "index.html",
            errorResponses: [
                {
                    httpStatus: 403,
                    responseHttpStatus: 200,
                    responsePagePath: "/index.html",
                    ttl: Duration.seconds(0),
                },
                {
                    httpStatus: 404,
                    responseHttpStatus: 200,
                    responsePagePath: "/index.html",
                    ttl: Duration.seconds(0),
                },
            ],
        });

        [RecordType.A, RecordType.AAAA].map((recordType) => {
            new RecordSet(this, `${recordType}RecordSet`, {
                recordType,
                zone: this.hostedZone,
                recordName: this.props.domainName,
                target: RecordTarget.fromAlias(new CloudFrontTarget(distribution)),
            });
        });

        new BucketDeployment(this, "DeployFrontend", {
            sources: [
                Source.asset(path.join(__dirname, "../../frontend/dist")),
                Source.jsonData("config.json", {
                    oidcProviderUrl: this.props.oidcProviderUrl.stringValue,
                    clientId: this.props.clientId.stringValue,
                    redirectUri: `https://${this.props.domainName}`,
                    authServerUrl: `https://${this.props.authApiDomain}`,
                    scopes: ["openid", "profile", "email"],
                    pairingServerUrl: `wss://${this.props.channelApiDomain}`,
                }),
            ],
            destinationBucket: this.bucket,
            distribution,
            distributionPaths: ["/*"],
            // Assets are content-hashed and old ones are pruned, so the deploy
            // need not block on the invalidation completing.
            waitForDistributionInvalidation: false,
        });
        return distribution;
    }
}
