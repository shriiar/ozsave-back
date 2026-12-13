import { ExtractJwt, Strategy } from 'passport-jwt'
import { PassportStrategy } from '@nestjs/passport'
import { Injectable, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectModel } from '@nestjs/mongoose'
import { Model } from 'mongoose'
import { IUser } from 'src/modules/users/user/users.interface'
import { User } from 'src/modules/users/user/users.model'
import { EnvVariables } from '../common/config/envConsts'

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
    constructor(
        private readonly conf: ConfigService,
        @InjectModel(User.name) private readonly userModel: Model<User>,
    ) {
        super({
            jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
            ignoreExpiration: false,
            secretOrKey: conf.get(EnvVariables.JWT_ACCESS_SECRET),
            algorithms: ['HS256'],
        })
    }

    // A token only works while its account exists and it was made after the
    // last "sign out everywhere" (password reset does this too).
    // Tokens from before this check carry no version and count as version 0.
    async validate({ ...rest }: IUser & { tv?: number }) {
        const user = await this.userModel.findById(rest._id).select('tokenVersion').lean()
        if (!user || (user.tokenVersion ?? 0) !== (rest.tv ?? 0)) {
            throw new UnauthorizedException('Your session has ended. Please sign in again.')
        }
        return rest
    }
}
