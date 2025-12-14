import {
  Injectable,
  InternalServerErrorException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import axios from 'axios';
import { Model } from 'mongoose';
import envConfig from 'src/common/config/envConfig';
import { IUser } from 'src/modules/users/user/users.interface';
import { User, UserDocument } from 'src/modules/users/user/users.model';

@Injectable()
export class BankingService {
  private readonly basiqBaseUrl = envConfig().BASIQ_BASE_URL as string; // e.g. https://au-api.basiq.io
  private readonly basiqTokenUrl = envConfig().BASIQ_TOKEN_URL as string;
  private readonly basiqVersion = envConfig().BASIQ_VERSION as string;
  private readonly basiqApiKey = process.env.BASIQ_API_KEY as string;

  // token cache
  private cachedAccessToken: string | null = null;
  private cachedAccessTokenExpMs = 0;

  constructor(@InjectModel(User.name) private readonly userModel: Model<User>) {}

  private async getBasiqAccessToken(): Promise<string> {
    if (
      this.cachedAccessToken &&
      Date.now() < this.cachedAccessTokenExpMs - 10_000
    ) {
      return this.cachedAccessToken;
    }

    try {
      const res = await axios.post(
        this.basiqTokenUrl,
        'grant_type=client_credentials',
        {
          headers: {
            Authorization: `Basic ${this.basiqApiKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'basiq-version': this.basiqVersion,
          },
        },
      );

      const accessToken = res.data?.access_token;
      const expiresIn = res.data?.expires_in ?? 3600;

      if (!accessToken) throw new Error('No access_token in response');

      this.cachedAccessToken = accessToken;
      this.cachedAccessTokenExpMs = Date.now() + expiresIn * 1000;

      return accessToken;
    } catch (err: any) {
      console.error('Basiq token error:', err?.response?.data || err.message);
      throw new InternalServerErrorException('Failed to get Basiq access token');
    }
  }

  private async ensureBasiqUser(user: IUser): Promise<{ userDoc: UserDocument; basiqUserId: string }> {
    const userDoc = (await this.userModel.findById(user._id)) as UserDocument | null;
    if (!userDoc) throw new InternalServerErrorException('User not found');

    if (userDoc.basiqUserId) {
      return { userDoc, basiqUserId: userDoc.basiqUserId };
    }

    const token = await this.getBasiqAccessToken();

    try {
      const res = await axios.post(
        `${this.basiqBaseUrl}/users`,
        {
          email: userDoc.email,
          firstName: userDoc.name,
          // You CAN include mobile here, but it won't fix old users that already exist.
          // mobile: userDoc.mobile,
        },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'basiq-version': this.basiqVersion,
          },
        },
      );

      const basiqUserId = res.data?.id;
      if (!basiqUserId) throw new Error('No user id returned from Basiq');

      userDoc.basiqUserId = basiqUserId;
      userDoc.basiqLinkedAt = new Date();
      userDoc.basiqStatus = 'pending';
      await userDoc.save();

      return { userDoc, basiqUserId };
    } catch (err: any) {
      console.error('Basiq create user error:', err?.response?.data || err.message);
      userDoc.basiqStatus = 'error';
      await userDoc.save().catch(() => {});
      throw new InternalServerErrorException('Failed to create Basiq user');
    }
  }

  private async createHostedAuthLink(params: {
    basiqUserId: string;
    mobile: string;
  }): Promise<string> {
    const token = await this.getBasiqAccessToken();

    try {
      // IMPORTANT: pass `mobile` HERE.
      // Docs: if not passed, Basiq tries to read mobile from user object; else error.  [oai_citation:3‡Basiq API](https://api.basiq.io/reference/postauthlink)
      const res = await axios.post(
        `${this.basiqBaseUrl}/users/${params.basiqUserId}/auth_link`,
        { mobile: params.mobile },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'basiq-version': this.basiqVersion,
          },
        },
      );

      const url = res.data?.links?.public || res.data?.url;
      if (!url) throw new Error('No auth_link URL returned from Basiq');

      return url;
    } catch (err: any) {
      console.error('Basiq auth_link error:', err?.response?.data || err.message);
      throw new InternalServerErrorException('Failed to create hosted consent URL');
    }
  }

  async connectCommBank(user: IUser): Promise<{ consentUrl: string }> {
    // TODO: stop hardcoding and store user mobile in your User model
    const mobile = '+61424604527';
    if (!mobile.startsWith('+')) {
      throw new BadRequestException('Mobile must be in E.164 format e.g. +614xxxxxxxx');
    }

    const { userDoc, basiqUserId } = await this.ensureBasiqUser(user);

    const consentUrl = await this.createHostedAuthLink({ basiqUserId, mobile });

    // optional: mark status after you generate URL
    userDoc.basiqStatus = 'pending';
    await userDoc.save().catch(() => {});

    return { consentUrl };
  }
}