import * as fs from "fs";
import * as path from "path";
import {afterAll, beforeAll, describe, expect, test} from "vitest";

import {layertwoDefaults} from "@layertwo/cdk-constructs";

import {App, Stack} from "aws-cdk-lib";
import {Template} from "aws-cdk-lib/assertions";
import {StringParameter} from "aws-cdk-lib/aws-ssm";

import {StageType} from "../lib/config";
import {FrontendStack} from "../lib/stacks/frontend";
import {FrontendCertificateStack} from "../lib/stacks/frontend-certificate";

const distDir = path.join(__dirname, "../frontend/dist");

beforeAll(() => {
    // Source.asset requires the directory to exist with at least one file.
    fs.mkdirSync(distDir, {recursive: true});
    fs.writeFileSync(path.join(distDir, "index.html"), "<html></html>");
});

afterAll(() => {
    fs.rmSync(distDir, {recursive: true, force: true});
});

describe("FrontendStack", () => {
    test("synthesizes expected resources", () => {
        const app = new App({propertyInjectors: layertwoDefaults()});
        const helperStack = new Stack(app, "HelperStack", {
            env: {account: "123456789012", region: "us-west-2"},
        });
        const certificateStack = new FrontendCertificateStack(app, "TestFrontendCert", {
            env: {account: "123456789012", region: "us-east-1"},
            stageType: StageType.PROD,
        });
        const stack = new FrontendStack(app, "TestFrontend", {
            env: {account: "123456789012", region: "us-west-2"},
            crossRegionReferences: true,
            stageType: StageType.PROD,
            domainName: certificateStack.domainName,
            certificate: certificateStack.certificate,
            authApiDomain: "api.example.com",
            tokenApiDomain: "token.example.com",
            profileApiDomain: "profile.example.com",
            channelApiDomain: "channel.example.com",
            oidcProviderUrl: StringParameter.fromStringParameterName(
                helperStack,
                "OidcParam",
                "/test/oidc-url",
            ),
            clientId: StringParameter.fromStringParameterName(
                helperStack,
                "ClientIdParam",
                "/test/client-id",
            ),
        });

        const template = Template.fromStack(stack);

        template.resourceCountIs("AWS::S3::Bucket", 1);
        template.resourceCountIs("AWS::CloudFront::Distribution", 1);
        template.resourceCountIs("AWS::Route53::RecordSet", 2);

        template.hasResourceProperties("AWS::S3::Bucket", {
            BucketName: "ffsync-frontend-prod",
            PublicAccessBlockConfiguration: {
                BlockPublicAcls: true,
                BlockPublicPolicy: true,
                IgnorePublicAcls: true,
                RestrictPublicBuckets: true,
            },
            VersioningConfiguration: {
                Status: "Enabled",
            },
            BucketEncryption: {
                ServerSideEncryptionConfiguration: [
                    {
                        ServerSideEncryptionByDefault: {
                            SSEAlgorithm: "AES256",
                        },
                    },
                ],
            },
        });

        template.hasResourceProperties("AWS::CloudFront::Distribution", {
            DistributionConfig: {
                DefaultRootObject: "index.html",
                PriceClass: "PriceClass_100",
            },
        });

        // The certificate lives in its own us-east-1 stack, which CloudFront reads
        // cross-region.
        const certificateTemplate = Template.fromStack(certificateStack);
        certificateTemplate.resourceCountIs("AWS::CertificateManager::Certificate", 1);
        certificateTemplate.hasResourceProperties("AWS::CertificateManager::Certificate", {
            DomainName: "prod.ffsync.layertwo.dev",
            ValidationMethod: "DNS",
        });
    });
});
