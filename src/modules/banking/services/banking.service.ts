// src/modules/banking/services/banking.service.ts
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import axios, { AxiosError } from 'axios';
import { Model } from 'mongoose';
import envConfig from 'src/common/config/envConfig';
import { IUser } from 'src/modules/users/user/users.interface';
import { User, UserDocument } from 'src/modules/users/user/users.model';

type BasiqStatus = 'not_linked' | 'pending' | 'linked' | 'error';

@Injectable()
export class BankingService {
  private readonly basiqBaseUrl = envConfig().BASIQ_BASE_URL as string; // e.g. https://au-api.basiq.io
  private readonly basiqTokenUrl = envConfig().BASIQ_TOKEN_URL as string; // e.g. https://au-api.basiq.io/token
  private readonly basiqVersion = envConfig().BASIQ_VERSION as string; // e.g. "3.0"
  private readonly basiqApiKey = process.env.BASIQ_API_KEY as string;

  // token cache
  private cachedAccessToken: string | null = null;
  private cachedAccessTokenExpMs = 0;

  constructor(@InjectModel(User.name) private readonly userModel: Model<User>) {}

  private formatAxiosError(err: any) {
    const ax = err as AxiosError;
    return ax?.response?.data || ax?.message || err;
  }

  // private getAuthHeaders(token: string) {
  //   return {
  //     Authorization: `Bearer ${token}`,
  //     'Content-Type': 'application/json',
  //     'basiq-version': this.basiqVersion,
  //   };
  // }

  // // Basiq access token retrieval with caching
  // private async getBasiqAccessToken(): Promise<string> {
  //   if (
  //     this.cachedAccessToken &&
  //     Date.now() < this.cachedAccessTokenExpMs - 10_000
  //   ) {
  //     return this.cachedAccessToken;
  //   }

  //   if (!this.basiqApiKey) {
  //     throw new InternalServerErrorException('Missing BASIQ_API_KEY in env');
  //   }

  //   try {
  //     const res = await axios.post(
  //       this.basiqTokenUrl,
  //       'grant_type=client_credentials',
  //       {
  //         headers: {
  //           Authorization: `Basic ${this.basiqApiKey}`,
  //           'Content-Type': 'application/x-www-form-urlencoded',
  //           'basiq-version': this.basiqVersion,
  //         },
  //       },
  //     );

  //     const accessToken = res.data?.access_token;
  //     const expiresIn = res.data?.expires_in ?? 3600;

  //     if (!accessToken) throw new Error('No access_token in response');

  //     this.cachedAccessToken = accessToken;
  //     this.cachedAccessTokenExpMs = Date.now() + expiresIn * 1000;

  //     return accessToken;
  //   } catch (err: any) {
  //     console.error('Basiq token error:', this.formatAxiosError(err));
  //     throw new InternalServerErrorException('Failed to get Basiq access token');
  //   }
  // }

  // /**
  //  * Ensure this OzSave user has a Basiq userId.
  //  * NOTE: We do NOT create Basiq user on signup. We create it only when user clicks connect.
  //  */
  // private async ensureBasiqUser(
  //   user: IUser,
  // ): Promise<{ userDoc: UserDocument; basiqUserId: string }> {
  //   const userDoc = (await this.userModel.findById(user._id)) as
  //     | UserDocument
  //     | null;
  //   if (!userDoc) throw new InternalServerErrorException('User not found');

  //   if (userDoc.basiqUserId) {
  //     return { userDoc, basiqUserId: userDoc.basiqUserId };
  //   }

  //   const token = await this.getBasiqAccessToken();

  //   try {
  //     const res = await axios.post(
  //       `${this.basiqBaseUrl}/users`,
  //       {
  //         email: userDoc.email,
  //         firstName: userDoc.name,
  //         // If you have userDoc.mobile stored, you can pass it here too
  //         // mobile: userDoc.mobile,
  //       },
  //       { headers: this.getAuthHeaders(token) },
  //     );

  //     const basiqUserId = res.data?.id;
  //     if (!basiqUserId) throw new Error('No user id returned from Basiq');

  //     userDoc.basiqUserId = basiqUserId;
  //     userDoc.basiqLinkedAt = new Date();
  //     userDoc.basiqStatus = 'pending';
  //     await userDoc.save();

  //     return { userDoc, basiqUserId };
  //   } catch (err: any) {
  //     console.error('Basiq create user error:', this.formatAxiosError(err));
  //     userDoc.basiqStatus = 'error';
  //     await userDoc.save().catch(() => {});
  //     throw new InternalServerErrorException('Failed to create Basiq user');
  //   }
  // }

  // /**
  //  * Hosted linking URL. This is what you open in browser.
  //  * You already confirmed this works with /auth_link.
  //  */
  // private async createHostedAuthLink(params: {
  //   basiqUserId: string;
  //   mobile: string;
  // }): Promise<string> {
  //   const token = await this.getBasiqAccessToken();

  //   if (!params.mobile?.startsWith('+')) {
  //     throw new BadRequestException(
  //       'Mobile must be in E.164 format e.g. +614xxxxxxxx',
  //     );
  //   }

  //   try {
  //     const res = await axios.post(
  //       `${this.basiqBaseUrl}/users/${params.basiqUserId}/auth_link`,
  //       { mobile: params.mobile },
  //       { headers: this.getAuthHeaders(token) },
  //     );

  //     const url = res.data?.links?.public || res.data?.url;
  //     if (!url) throw new Error('No auth_link URL returned from Basiq');

  //     return url;
  //   } catch (err: any) {
  //     console.error('Basiq auth_link error:', this.formatAxiosError(err));
  //     throw new InternalServerErrorException(
  //       'Failed to create hosted consent URL',
  //     );
  //   }
  // }

  // /**
  //  * Public: called by controller when user clicks "Connect CommBank".
  //  * Returns consentUrl only. Frontend opens it.
  //  */
  // async connectCommBank(user: IUser): Promise<{ consentUrl: string }> {
  //   // DEV: hardcoded mobile. In prod store it on User model and require it.
  //   const mobile = '+61424604527';

  //   const { userDoc, basiqUserId } = await this.ensureBasiqUser(user);

  //   const consentUrl = await this.createHostedAuthLink({ basiqUserId, mobile });

  //   // Keep pending until we actually see an ACTIVE connection + accounts
  //   userDoc.basiqStatus = 'pending';
  //   await userDoc.save().catch(() => {});

  //   return { consentUrl };
  // }

  // /**
  //  * Fetch raw connections list (no status mutation here).
  //  */
  // async getBasiqConnections(user: IUser) {
  //   const userDoc = await this.userModel.findById(user._id);
  //   if (!userDoc) throw new InternalServerErrorException('User not found');
  //   if (!userDoc.basiqUserId) {
  //     throw new BadRequestException(
  //       'User is not linked to Basiq yet. Call /banking/connect first.',
  //     );
  //   }

  //   const token = await this.getBasiqAccessToken();

  //   try {
  //     const res = await axios.get(
  //       `${this.basiqBaseUrl}/users/${userDoc.basiqUserId}/connections`,
  //       { headers: this.getAuthHeaders(token) },
  //     );

  //     const connections = res.data?.data ?? res.data ?? [];
  //     const count = Array.isArray(connections) ? connections.length : 0;

  //     return {
  //       basiqStatus: userDoc.basiqStatus as BasiqStatus,
  //       connectionCount: count,
  //       connections,
  //     };
  //   } catch (err: any) {
  //     console.error('Basiq get connections error:', this.formatAxiosError(err));
  //     throw new InternalServerErrorException('Failed to fetch Basiq connections');
  //   }
  // }

  // /**
  //  * Fetch raw accounts list (no status mutation here).
  //  */
  // async getBasiqAccounts(user: IUser) {
  //   const userDoc = await this.userModel.findById(user._id);
  //   if (!userDoc) throw new InternalServerErrorException('User not found');
  //   if (!userDoc.basiqUserId) {
  //     throw new BadRequestException(
  //       'User is not linked to Basiq yet. Call /banking/connect first.',
  //     );
  //   }

  //   const token = await this.getBasiqAccessToken();

  //   try {
  //     const res = await axios.get(
  //       `${this.basiqBaseUrl}/users/${userDoc.basiqUserId}/accounts`,
  //       { headers: this.getAuthHeaders(token) },
  //     );

  //     const accounts = res.data?.data ?? res.data ?? [];
  //     const count = Array.isArray(accounts) ? accounts.length : 0;

  //     return {
  //       basiqStatus: userDoc.basiqStatus as BasiqStatus,
  //       accountCount: count,
  //       accounts,
  //     };
  //   } catch (err: any) {
  //     console.error('Basiq get accounts error:', this.formatAxiosError(err));
  //     throw new InternalServerErrorException('Failed to fetch Basiq accounts');
  //   }
  // }

  // /**
  //  * IMPORTANT: trigger a refresh so Basiq fetches newest connections/accounts.
  //  * Use this after user finishes hosted auth flow, then poll /banking/status.
  //  */
  // async refreshBasiqConnections(user: IUser) {
  //   const userDoc = await this.userModel.findById(user._id);
  //   if (!userDoc) throw new InternalServerErrorException('User not found');
  //   if (!userDoc.basiqUserId) {
  //     throw new BadRequestException(
  //       'User is not linked to Basiq yet. Call /banking/connect first.',
  //     );
  //   }

  //   const token = await this.getBasiqAccessToken();

  //   try {
  //     await axios.post(
  //       `${this.basiqBaseUrl}/users/${userDoc.basiqUserId}/connections/refresh`,
  //       {},
  //       {
  //         headers: {
  //           Authorization: `Bearer ${token}`,
  //           'Content-Type': 'application/json',
  //           'basiq-version': this.basiqVersion,
  //         },
  //       },
  //     );
    

  //     userDoc.basiqStatus = 'pending';
  //     await userDoc.save().catch(() => {});

  //     return { ok: true };
  //   } catch (err: any) {
  //     console.error('Basiq refresh error:', this.formatAxiosError(err));
  //     throw new InternalServerErrorException('Failed to refresh connections');
  //   }
  // }

  // /**
  //  * One source of truth for "is user actually linked?"
  //  * Rule:
  //  * - linked: >=1 ACTIVE connection AND accountCount > 0
  //  * - error: connections exist AND all are failed/error
  //  * - pending: otherwise
  //  */
  // async getBankingStatus(user: IUser) {
  //   const userDoc = await this.userModel.findById(user._id);
  //   if (!userDoc) throw new InternalServerErrorException('User not found');

  //   if (!userDoc.basiqUserId) {
  //     return {
  //       basiqStatus: 'not_linked' as BasiqStatus,
  //       connectionCount: 0,
  //       activeCount: 0,
  //       failedCount: 0,
  //       accountCount: 0,
  //     };
  //   }

  //   const token = await this.getBasiqAccessToken();

  //   try {
  //     const [connRes, accRes] = await Promise.all([
  //       axios.get(
  //         `${this.basiqBaseUrl}/users/${userDoc.basiqUserId}/connections`,
  //         { headers: this.getAuthHeaders(token) },
  //       ),
  //       axios.get(`${this.basiqBaseUrl}/users/${userDoc.basiqUserId}/accounts`, {
  //         headers: this.getAuthHeaders(token),
  //       }),
  //     ]);

  //     console.log(connRes, accRes);

  //     const connections = connRes.data?.data ?? connRes.data ?? [];
  //     const accounts = accRes.data?.data ?? accRes.data ?? [];

  //     const connectionCount = Array.isArray(connections) ? connections.length : 0;
  //     const accountCount = Array.isArray(accounts) ? accounts.length : 0;

  //     // Basiq may use `status` or `state`. We support both.
  //     const statuses: string[] = Array.isArray(connections)
  //       ? connections.map((c: any) => String(c.status ?? c.state ?? 'unknown'))
  //       : [];

  //     const norm = (s: string) => s.toLowerCase();

  //     const activeCount = statuses.filter((s) =>
  //       ['active', 'connected', 'available', 'ok'].includes(norm(s)),
  //     ).length;

  //     const failedCount = statuses.filter((s) =>
  //       ['failed', 'error', 'invalid', 'rejected'].includes(norm(s)),
  //     ).length;

  //     let computed: BasiqStatus = 'pending';

  //     if (activeCount > 0 && accountCount > 0) computed = 'linked';
  //     else if (connectionCount > 0 && failedCount === connectionCount)
  //       computed = 'error';
  //     else computed = 'pending';

  //     if ((userDoc.basiqStatus as string) !== computed) {
  //       userDoc.basiqStatus = computed;
  //       await userDoc.save().catch(() => {});
  //     }

  //     return {
  //       basiqStatus: computed,
  //       connectionCount,
  //       activeCount,
  //       failedCount,
  //       accountCount,
  //     };
  //   } catch (err: any) {
  //     console.error('Basiq status error:', this.formatAxiosError(err));
  //     // Don’t overwrite status here. Just report error.
  //     throw new InternalServerErrorException('Failed to compute banking status');
  //   }
  // }
}