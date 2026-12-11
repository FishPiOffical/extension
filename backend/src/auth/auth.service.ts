import { BadRequestException, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import Fishpi, { IUserLite } from 'fishpi';

const V3_ME_ENDPOINT = 'https://fishpi.cn/api/v3/me';
const V3_ME_TIMEOUT_MS = 8000;

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
  ) {}

  parseV3Token(header: string | string[] | undefined) {
    const value = Array.isArray(header) ? header[0] : header;
    const match = /^(?:Bearer\s+)?([^\s]+)$/i.exec((value || '').trim());
    return match ? match[1] : null;
  }

  async fetchV3User(accessToken: string) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), V3_ME_TIMEOUT_MS);
    try {
      const response = await fetch(V3_ME_ENDPOINT, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) {
        throw new BadRequestException('V3 令牌无效或已过期');
      }
      if (!response.ok) {
        throw new BadRequestException('获取 V3 用户信息失败');
      }
      const payload: any = await response.json();
      const data = payload?.data;
      if (!data?.id || !data?.userName) {
        throw new BadRequestException('获取 V3 用户信息失败');
      }
      return data;
    } catch (error: any) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new BadRequestException(error?.name === 'AbortError' ? 'V3 用户信息获取超时' : '获取 V3 用户信息失败');
    } finally {
      clearTimeout(timeout);
    }
  }

  async login(user: IUserLite) {
    const userDetail = await this.usersService.getUser(user.userName);
    await this.usersService.save(userDetail)
    const isAdmin = userDetail?.role === '管理员';
    const payload = { username: user.userName, sub: user.oId, isAdmin };
    return {
      access_token: this.jwtService.sign(payload),
      user: {
        id: user.oId,
        username: user.userName,
        isAdmin,
      },
    };
  }
}
