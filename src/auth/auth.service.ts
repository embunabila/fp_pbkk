import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { User } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import type { JwtPayload } from './types';

// Refresh token di-hash dengan SHA-256, bukan bcrypt:
// bcrypt hanya membaca 72 byte pertama, sedangkan JWT jauh lebih panjang.
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async register(dto: RegisterDto) {
    // Email and ID number (NRP/NIP) must both be unique.
    const taken = await this.prisma.user.findFirst({
      where: { OR: [{ email: dto.email }, { idNumber: dto.idNumber }] },
    });
    if (taken) {
      throw new ConflictException(
        taken.email === dto.email ? 'Email sudah terdaftar' : 'Nomor identitas sudah terdaftar',
      );
    }

    const user = await this.prisma.user.create({
      data: {
        name: dto.name,
        email: dto.email,
        userType: dto.userType,
        idNumber: dto.idNumber,
        phone: dto.phone,
        passwordHash: await bcrypt.hash(dto.password, 10),
        // role tidak diisi: selalu default PEMINJAM
      },
    });
    return this.toPublic(user);
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Email atau password salah');
    }
    const tokens = await this.issueTokens(user);
    return { user: this.toPublic(user), ...tokens };
  }

  async refresh(refreshToken: string | undefined) {
    if (!refreshToken) throw new UnauthorizedException('Refresh token tidak ada');

    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Refresh token tidak valid');
    }

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    // Token harus sama dengan yang terakhir disimpan (rotasi + logout).
    if (!user || user.refreshTokenHash !== sha256(refreshToken)) {
      throw new UnauthorizedException('Refresh token tidak valid');
    }
    const tokens = await this.issueTokens(user);
    return { user: this.toPublic(user), ...tokens };
  }

  async logout(userId: string) {
    await this.prisma.user.update({ where: { id: userId }, data: { refreshTokenHash: null } });
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    return this.toPublic(user);
  }

  private async issueTokens(user: User) {
    const payload: JwtPayload = { sub: user.id, email: user.email, role: user.role };

    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: '15m',
    });
    // jti acak supaya tiap refresh token unik, walaupun dibuat di detik yang sama.
    const refreshToken = await this.jwt.signAsync(
      { ...payload, jti: randomUUID() },
      { secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'), expiresIn: '7d' },
    );

    await this.prisma.user.update({
      where: { id: user.id },
      data: { refreshTokenHash: sha256(refreshToken) },
    });
    return { accessToken, refreshToken };
  }

  // Jangan pernah kirim hash password atau hash token ke client.
  private toPublic(user: User) {
    const { passwordHash: _p, refreshTokenHash: _r, ...rest } = user;
    return rest;
  }
}