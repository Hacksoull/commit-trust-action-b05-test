import { CommitTrustError, errorMessage } from '../errors.js';
import type { CommitTrustPolicy } from '../config/types.js';
import type { Logger } from '../logger.js';
import type { MembershipEvaluation, MembershipStatus, TeamEvaluation } from '../types.js';
import { GitHubClient } from './client.js';

interface MembershipResponse {
  state: 'active' | 'pending';
  role: 'admin' | 'member' | 'billing_manager' | string;
}

interface TeamMembershipResponse {
  state: 'active' | 'pending';
  role: string;
}

export interface MembershipCheckerOptions {
  client: GitHubClient | null;
  policy: CommitTrustPolicy;
  logger: Logger;
  unavailableReason?: string;
}

export class MembershipChecker {
  private readonly cache = new Map<string, MembershipEvaluation>();

  constructor(private readonly options: MembershipCheckerOptions) {}

  async check(login: string): Promise<MembershipEvaluation> {
    const key = login.toLowerCase();
    const cached = this.cache.get(key);
    if (cached) return cached;
    const evaluation = await this.evaluate(login);
    this.cache.set(key, evaluation);
    return evaluation;
  }

  private async evaluate(login: string): Promise<MembershipEvaluation> {
    const { policy, client, logger } = this.options;
    const organization = policy.githubMembership.organization ?? '';
    const base: MembershipEvaluation = {
      login,
      organization,
      status: 'MEMBERSHIP_UNAVAILABLE',
      state: 'unavailable',
      role: null,
      teams: [],
      message: '',
      required: policy.githubMembership.required,
    };

    if (!client) {
      return {
        ...base,
        status: 'MEMBERSHIP_UNAVAILABLE',
        message:
          this.options.unavailableReason ??
          'GitHub App credentials are not configured, so organisation membership cannot be verified. Configure github-app-id, github-app-installation-id and github-app-private-key.',
      };
    }

    if (!organization) {
      return {
        ...base,
        status: 'MEMBERSHIP_CONFIGURATION_INVALID',
        message: 'github_membership.organization is not configured.',
      };
    }

    try {
      const response = await client.get<MembershipResponse>(`/orgs/${encodeURIComponent(organization)}/memberships/${encodeURIComponent(login)}`, {
        allowStatus: [404],
      });

      if (response.status === 404) {
        return {
          ...base,
          status: 'NOT_A_MEMBER',
          state: 'absent',
          message: `${login} is not an active member of ${organization} (no membership record, or a pending invitation GitHub does not expose as membership).`,
        };
      }

      const state = response.data?.state === 'active' ? 'active' : 'pending';
      if (state === 'pending') {
        return {
          ...base,
          status: 'MEMBERSHIP_PENDING',
          state: 'pending',
          role: response.data?.role ?? null,
          message: `${login} has a pending invitation to ${organization}; pending is not active membership.`,
        };
      }

      const teams: TeamEvaluation[] = [];
      for (const slug of policy.githubMembership.teams) {
        teams.push(await this.checkTeam(client, organization, slug, login));
      }
      const teamFailure = teams.find((team) => team.state !== 'active');
      if (teamFailure) {
        return {
          ...base,
          status: teamFailure.status,
          state: teamFailure.state,
          role: response.data?.role ?? null,
          teams,
          message: teamFailure.message,
        };
      }

      logger.debug('Organisation membership verified', { login, organization });
      return {
        ...base,
        status: teams.length > 0 ? 'TEAM_MEMBERSHIP_VERIFIED' : 'MEMBERSHIP_VERIFIED',
        state: 'active',
        role: response.data?.role ?? null,
        teams,
        message:
          teams.length > 0
            ? `${login} is an active member of ${organization} and of team(s) ${policy.githubMembership.teams.join(', ')}.`
            : `${login} is an active member of ${organization}.`,
      };
    } catch (error) {
      const code = error instanceof CommitTrustError ? error.code : 'API_UNAVAILABLE';
      const status: MembershipStatus = 'MEMBERSHIP_UNAVAILABLE';
      const message =
        code === 'API_FORBIDDEN'
          ? `Membership lookup for ${login} was denied. The GitHub App needs the "Members" organisation read permission (read:org).`
          : `Membership lookup for ${login} could not be completed: ${errorMessage(error)}`;
      logger.debug('Membership lookup unavailable', { login, code });
      return { ...base, status, message };
    }
  }

  private async checkTeam(client: GitHubClient, organization: string, slug: string, login: string): Promise<TeamEvaluation> {
    try {
      const response = await client.get<TeamMembershipResponse>(
        `/orgs/${encodeURIComponent(organization)}/teams/${encodeURIComponent(slug)}/memberships/${encodeURIComponent(login)}`,
        { allowStatus: [404] },
      );
      if (response.status === 404) {
        return {
          slug,
          state: 'absent',
          status: 'NOT_A_TEAM_MEMBER',
          message: `${login} is not a member of team ${slug} in ${organization}.`,
        };
      }
      const state = response.data?.state;
      if (state === 'active') {
        return {
          slug,
          state: 'active',
          status: 'TEAM_MEMBERSHIP_VERIFIED',
          message: `${login} is an active member of team ${slug}.`,
        };
      }
      if (state === 'pending') {
        return {
          slug,
          state: 'pending',
          status: 'TEAM_MEMBERSHIP_PENDING',
          message: `${login} has a pending invitation to team ${slug}; pending is not active membership.`,
        };
      }
      return {
        slug,
        state: 'unavailable',
        status: 'MEMBERSHIP_UNAVAILABLE',
        message: `Team membership for ${slug} returned an unrecognised state; access is not verified.`,
      };
    } catch (error) {
      return {
        slug,
        state: 'unavailable',
        status: 'MEMBERSHIP_UNAVAILABLE',
        message: `Team membership lookup for ${slug} could not be completed: ${errorMessage(error)}`,
      };
    }
  }
}
