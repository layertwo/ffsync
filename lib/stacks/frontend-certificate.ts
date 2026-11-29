import {Construct} from "constructs";

import {Stack, StackProps} from "aws-cdk-lib";
import {Certificate, CertificateValidation, ICertificate} from "aws-cdk-lib/aws-certificatemanager";
import {HostedZone} from "aws-cdk-lib/aws-route53";

import {BASE_DOMAIN, HOSTED_ZONE_ID, StageType} from "../config";

export interface FrontendCertificateStackProps extends StackProps {
    stageType: StageType;
}

// CloudFront only accepts certificates from us-east-1, so this stack is
// deployed there and read cross-region by the frontend stack.
export class FrontendCertificateStack extends Stack {
    public readonly domainName: string;
    public readonly certificate: ICertificate;

    constructor(scope: Construct, id: string, props: FrontendCertificateStackProps) {
        super(scope, id, props);

        this.domainName = `${props.stageType.toLowerCase()}.${BASE_DOMAIN}`;
        this.certificate = new Certificate(this, "Certificate", {
            domainName: this.domainName,
            validation: CertificateValidation.fromDns(
                HostedZone.fromHostedZoneAttributes(this, "HostedZone", {
                    hostedZoneId: HOSTED_ZONE_ID,
                    zoneName: BASE_DOMAIN,
                }),
            ),
        });
    }
}
