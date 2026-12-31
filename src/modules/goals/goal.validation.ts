import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { StrictBoolean } from '../../common/decorators/strict-boolean.decorator';
import { AsSent, IfSent } from '../../common/decorators/as-sent.decorator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_AMOUNT = 1_000_000;

export class AddGoalDto {
    @ApiProperty({ example: 'MacBook' })
    @AsSent()
    @IsString() @IsNotEmpty({ message: 'Give the goal a name' })
    @MinLength(3, { message: 'The name needs at least 3 letters' })
    @MaxLength(30, { message: 'The name can be up to 30 letters' })
    name: string;

    // (checks run bottom to top and stop at the first problem: a number first, then its size)
    @ApiProperty({ example: 2000 })
    @Max(MAX_AMOUNT, { message: 'The goal can be up to $1,000,000' })
    @Min(1, { message: 'The goal needs to be at least $1' })
    @IsNumber({}, { message: 'Amount must be a number' })
    target: number;

    @ApiProperty({ example: '2027-03-01', description: 'Needed by, YYYY-MM-DD' })
    @Matches(DAY, { message: 'The date must look like 2027-03-01' })
    deadline: string;

    @ApiProperty({ required: false, example: 300, description: 'Already set aside' })
    @IsOptional()
    @Max(MAX_AMOUNT, { message: 'Saved can be up to $1,000,000' })
    @Min(0, { message: "Saved can't be less than $0" })
    @IsNumber({}, { message: 'Amount must be a number' })
    saved?: number;

    @ApiProperty({ required: false, example: 'laptop' })
    @IsOptional() @IsString() @MaxLength(30)
    icon?: string | null;

    // The phone's own tag for this new goal: if the add is sent again (the answer got lost, or "Try again"),
    // the goal already added with this tag comes back instead of a second one
    @ApiProperty({ required: false, example: 'c_lq2x9a_7f3k' })
    @IsOptional()
    @IsString({ message: 'clientId must be a string' })
    @MaxLength(64, { message: 'clientId must be at most 64 characters' })
    @Matches(/^[A-Za-z0-9_-]+$/, { message: 'clientId can only have letters, numbers, - and _' })
    clientId?: string;
}

export class EditGoalDto {
    @ApiProperty({ required: false })
    @AsSent()
    @IsOptional() @IsString()
    @MinLength(3, { message: 'The name needs at least 3 letters' })
    @MaxLength(30, { message: 'The name can be up to 30 letters' })
    name?: string;

    @ApiProperty({ required: false })
    @IsOptional()
    @Max(MAX_AMOUNT, { message: 'The goal can be up to $1,000,000' })
    @Min(1, { message: 'The goal needs to be at least $1' })
    @IsNumber({}, { message: 'Amount must be a number' })
    target?: number;

    @ApiProperty({ required: false, example: '2027-03-01' })
    @IsOptional() @Matches(DAY, { message: 'The date must look like 2027-03-01' })
    deadline?: string;

    @ApiProperty({ required: false })
    @IsOptional() @IsString() @MaxLength(30)
    icon?: string | null;

    @ApiProperty({ required: false, description: 'Reached but not bought yet: stop asking' })
    @StrictBoolean({ optional: true })
    notYet?: boolean;
}

export class GoalAmountDto {
    @ApiProperty({ example: 200 })
    @Max(MAX_AMOUNT, { message: 'The amount can be up to $1,000,000' })
    @Min(0, { message: "The amount can't be less than $0" })
    @IsNumber({}, { message: 'Amount must be a number' })
    amount: number;
}

/** "Give me more time": a new date for a goal */
export class GoalMoreTimeDto {
    @ApiProperty({ example: '2027-06-01', description: 'The new date, YYYY-MM-DD' })
    @Matches(DAY, { message: 'The date must look like 2027-06-01' })
    deadline: string;
}

/** "Close this goal" */
export class CloseGoalDto {
    @ApiProperty({ example: true, description: 'true: they still have the money (it goes to their other goals); false: they spent it' })
    @StrictBoolean({ message: 'Say whether you still have the money' })
    kept: boolean;
}
