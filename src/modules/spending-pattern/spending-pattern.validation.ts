import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsNumber, IsOptional, Max, Min } from 'class-validator';

export class WeekAnswerDto {
    @ApiProperty({ enum: ['quiet', 'missed', 'added'], description: 'Quiet week / Missed some / Add what I missed' })
    @IsIn(['quiet', 'missed', 'added'], { message: 'Pick quiet, missed or added' })
    answer: 'quiet' | 'missed' | 'added';

    @ApiProperty({ required: false, example: 60, description: "With 'added': about how much was missed, in dollars" })
    @IsOptional() @IsNumber({}, { message: 'Amount must be a number' })
    @Min(1, { message: 'Add at least $1' })
    @Max(100_000, { message: 'That looks too big for one week' })
    amount?: number;
}

export class OneOffChoiceDto {
    @ApiProperty({ description: 'true: count it as usual spending · false: keep it as a one-off' })
    // Checked as sent: the global implicit conversion would turn any text, even "false", into true
    @Transform(({ obj, key }) => obj[key])
    @IsBoolean({ message: 'counted must be true or false' })
    counted: boolean;
}
