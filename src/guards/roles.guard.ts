import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { UsersService } from "src/modules/users/user/services/users.service";
import { DEFAULT_TIMEZONE } from "src/common/config/timezone.config";

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector, private userService: UsersService) {}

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
}