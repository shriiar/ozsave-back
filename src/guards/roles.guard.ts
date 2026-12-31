import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { InjectConnection } from "@nestjs/mongoose";
import mongoose, { Types } from "mongoose";
import { UsersService } from "src/modules/users/user/services/users.service";
import { DEFAULT_TIMEZONE } from "src/common/config/timezone.config";

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private userService: UsersService,
    @InjectConnection() private readonly connection: mongoose.Connection,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const roles = this.reflector.get<string[]>("roles", context.getHandler());
    const request = context.switchToHttp().getRequest();

    // ✅ If JwtAuthGuard didn’t attach user, it’s not authenticated
    if (!request?.user?._id) {
      throw new UnauthorizedException("Unauthorized");
    }

    const { _id } = request.user;

    const user = await this.userService.findFullUserById(_id);

    // ✅ Token exists but user missing in DB => treat as invalid session
    if (!user) {
      throw new UnauthorizedException("Unauthorized");
    }

    // attach defaults
    user.timezone = DEFAULT_TIMEZONE;

    // Admin is whoever their house names as its admin, nothing else. The role kept on the person can
    // fall out of step (say they left while being handed admin, then joined another house), so it's
    // worked out afresh here: admin of the house they're in now, or an ordinary member.
    user.role = (await this.isHouseAdmin(user)) ? "admin" : "user";

    // ✅ If route has no role requirement, allow any authenticated user
    if (!roles || roles.length === 0) {
      request.user = user;
      return true;
    }

    const isAuthorized = roles.includes(user.role);

    if (!isAuthorized) {
      throw new ForbiddenException("Forbidden");
    }

    // ✅ put full user back onto request for controllers
    request.user = user;
    return true;
  }

  private async isHouseAdmin(user: { _id?: any; house?: any }): Promise<boolean> {
    if (!user?.house || !Types.ObjectId.isValid(String(user.house))) return false;
    const house = await this.connection
      .collection("houses")
      .findOne({ _id: new Types.ObjectId(String(user.house)) }, { projection: { admin: 1, members: 1 } });
    if (!house || String(house.admin) !== String(user._id)) return false;
    return ((house.members ?? []) as any[]).some((m) => String(m) === String(user._id));
  }
}