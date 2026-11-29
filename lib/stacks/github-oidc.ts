import {GitHubOidcRole} from "@layertwo/cdk-constructs";
import {Construct} from "constructs";

import {CfnOutput, Duration, Stack, StackProps} from "aws-cdk-lib";

export interface GitHubOidcStackProps extends StackProps {
    readonly githubOrg: string;
    readonly githubRepo: string;
    readonly githubBranch?: string;
    readonly githubEnvironment?: string;
}

// The role construct creates the GitHubOidcProvider child on this stack.
// Reference: https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws
export class GitHubOidcStack extends Stack {
    public readonly role: GitHubOidcRole;

    constructor(scope: Construct, id: string, props: GitHubOidcStackProps) {
        super(scope, id, props);

        this.role = new GitHubOidcRole(this, "GitHubActionsRole", {
            owner: props.githubOrg,
            repo: props.githubRepo,
            branch: props.githubBranch,
            environment: props.githubEnvironment,
            roleName: "GitHubActionsDeployRole",
            maxSessionDuration: Duration.hours(1),
        });

        // Output the role ARN for use in GitHub secrets
        new CfnOutput(this, "GitHubActionsRoleArn", {
            value: this.role.roleArn,
            description:
                "ARN of the IAM role for GitHub Actions (add to GitHub secrets as AWS_ROLE_ARN)",
            exportName: "GitHubActionsRoleArn",
        });
    }
}
