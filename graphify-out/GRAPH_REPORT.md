# Graph Report - .  (2026-04-23)

## Corpus Check
- Corpus is ~37,326 words - fits in a single context window. You may not need a graph.

## Summary
- 496 nodes · 582 edges · 67 communities detected
- Extraction: 89% EXTRACTED · 11% INFERRED · 0% AMBIGUOUS · INFERRED: 62 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Balance & Settlement Management|Balance & Settlement Management]]
- [[_COMMUNITY_Gemini AI Financial Insights|Gemini AI Financial Insights]]
- [[_COMMUNITY_Cost & Income Analytics|Cost & Income Analytics]]
- [[_COMMUNITY_Authentication & Authorization|Authentication & Authorization]]
- [[_COMMUNITY_User Analytics Dashboard|User Analytics Dashboard]]
- [[_COMMUNITY_Admin User Management|Admin User Management]]
- [[_COMMUNITY_Billing Management|Billing Management]]
- [[_COMMUNITY_Error Handling & Filters|Error Handling & Filters]]
- [[_COMMUNITY_Income Tracking|Income Tracking]]
- [[_COMMUNITY_Role-Based Access Control|Role-Based Access Control]]
- [[_COMMUNITY_Project Tech Stack|Project Tech Stack]]
- [[_COMMUNITY_Income Analytics Processing|Income Analytics Processing]]
- [[_COMMUNITY_Cost Analytics Processing|Cost Analytics Processing]]
- [[_COMMUNITY_User Invitations|User Invitations]]
- [[_COMMUNITY_Settlement Controller|Settlement Controller]]
- [[_COMMUNITY_Cost Validation DTOs|Cost Validation DTOs]]
- [[_COMMUNITY_User Analytics Controller|User Analytics Controller]]
- [[_COMMUNITY_Email Verification|Email Verification]]
- [[_COMMUNITY_HTTP Request Logging|HTTP Request Logging]]
- [[_COMMUNITY_MongoDB Configuration|MongoDB Configuration]]
- [[_COMMUNITY_Response Transformer|Response Transformer]]
- [[_COMMUNITY_HTTP Exception Filter|HTTP Exception Filter]]
- [[_COMMUNITY_Income Validation DTOs|Income Validation DTOs]]
- [[_COMMUNITY_Banking API Integration|Banking API Integration]]
- [[_COMMUNITY_House Controller|House Controller]]
- [[_COMMUNITY_House Service|House Service]]
- [[_COMMUNITY_Billing Validation DTOs|Billing Validation DTOs]]
- [[_COMMUNITY_JWT Strategy|JWT Strategy]]
- [[_COMMUNITY_App Icon & PWA Assets|App Icon & PWA Assets]]
- [[_COMMUNITY_App Module Bootstrap|App Module Bootstrap]]
- [[_COMMUNITY_Request Validation Middleware|Request Validation Middleware]]
- [[_COMMUNITY_MongoDB ID Validation|MongoDB ID Validation]]
- [[_COMMUNITY_Settlement Validation DTOs|Settlement Validation DTOs]]
- [[_COMMUNITY_Auth Validation DTOs|Auth Validation DTOs]]
- [[_COMMUNITY_Cost Model|Cost Model]]
- [[_COMMUNITY_Income Model|Income Model]]
- [[_COMMUNITY_Verification Module|Verification Module]]
- [[_COMMUNITY_Verification Validation DTOs|Verification Validation DTOs]]
- [[_COMMUNITY_Banking Controller|Banking Controller]]
- [[_COMMUNITY_Email Controller|Email Controller]]
- [[_COMMUNITY_Billing Model|Billing Model]]
- [[_COMMUNITY_Database Module|Database Module]]
- [[_COMMUNITY_Settlement Module|Settlement Module]]
- [[_COMMUNITY_Settlement Model|Settlement Model]]
- [[_COMMUNITY_Auth Module|Auth Module]]
- [[_COMMUNITY_Cost Module|Cost Module]]
- [[_COMMUNITY_Income Module|Income Module]]
- [[_COMMUNITY_User Analytics Model|User Analytics Model]]
- [[_COMMUNITY_User Analytics Module|User Analytics Module]]
- [[_COMMUNITY_Balance Module|Balance Module]]
- [[_COMMUNITY_Balance Model|Balance Model]]
- [[_COMMUNITY_Verification Model|Verification Model]]
- [[_COMMUNITY_Banking Module|Banking Module]]
- [[_COMMUNITY_Admin Module|Admin Module]]
- [[_COMMUNITY_Admin Validation DTOs|Admin Validation DTOs]]
- [[_COMMUNITY_Users Model|Users Model]]
- [[_COMMUNITY_Users Module|Users Module]]
- [[_COMMUNITY_House Module|House Module]]
- [[_COMMUNITY_House Model|House Model]]
- [[_COMMUNITY_House Validation DTOs|House Validation DTOs]]
- [[_COMMUNITY_Gemini Module|Gemini Module]]
- [[_COMMUNITY_Email Module|Email Module]]
- [[_COMMUNITY_Billing Module|Billing Module]]
- [[_COMMUNITY_Cron Module|Cron Module]]
- [[_COMMUNITY_Analytics Model|Analytics Model]]
- [[_COMMUNITY_Analytics Module|Analytics Module]]
- [[_COMMUNITY_JWT Auth Guard|JWT Auth Guard]]

## God Nodes (most connected - your core abstractions)
1. `GemeniService` - 34 edges
2. `UserAnalyticsService` - 25 edges
3. `AnalyticsService` - 18 edges
4. `CostService` - 10 edges
5. `IncomeService` - 10 edges
6. `UserIncomeAnalyticsService` - 10 edges
7. `UserCostAnalyticsService` - 10 edges
8. `BalanceService` - 10 edges
9. `BillingService` - 10 edges
10. `AdminService` - 9 edges

## Surprising Connections (you probably didn't know these)
- `hashPassword()` --calls--> `hash()`  [INFERRED]
  /Applications/projects/ozsave-back/src/utils/bcrypt.utils.ts → /Applications/projects/ozsave-back/src/modules/verification/services/verification.service.ts

## Hyperedges (group relationships)
- **OzSave Testing Suite** — readme_unit_tests, readme_e2e_tests, readme_test_coverage [INFERRED 0.85]
- **NestJS Technology Stack** — readme_nestjs, readme_nodejs, readme_typescript, readme_yarn [INFERRED 0.88]

## Communities

### Community 0 - "Balance & Settlement Management"
Cohesion: 0.06
Nodes (11): BalanceController, BalanceService, isSameId(), splitEvenCents(), toId(), CommonService, CostController, CostService (+3 more)

### Community 1 - "Gemini AI Financial Insights"
Cohesion: 0.1
Nodes (2): GemeniController, GemeniService

### Community 2 - "Cost & Income Analytics"
Cohesion: 0.13
Nodes (2): AnalyticsController, AnalyticsService

### Community 3 - "Authentication & Authorization"
Cohesion: 0.1
Nodes (7): AuthController, AuthService, comparePassword(), hashPassword(), EmailService, hash(), VerificationService

### Community 4 - "User Analytics Dashboard"
Cohesion: 0.19
Nodes (1): UserAnalyticsService

### Community 5 - "Admin User Management"
Cohesion: 0.11
Nodes (2): AdminController, AdminService

### Community 6 - "Billing Management"
Cohesion: 0.13
Nodes (2): BillingController, BillingService

### Community 7 - "Error Handling & Filters"
Cohesion: 0.12
Nodes (7): AllExceptionsFilter, handleAxiosError(), handleCastError(), handleDublicateError(), handleJwtError(), handlePipeError(), handleValidationError()

### Community 8 - "Income Tracking"
Cohesion: 0.14
Nodes (2): IncomeController, IncomeService

### Community 9 - "Role-Based Access Control"
Cohesion: 0.15
Nodes (2): RolesGuard, UsersService

### Community 10 - "Project Tech Stack"
Cohesion: 0.2
Nodes (12): CircleCI, End-to-End Tests, Kamil Myśliwiec, MIT License, NestJS Framework, Node.js, Open Collective, OzSave Backend (NestJS Starter) (+4 more)

### Community 11 - "Income Analytics Processing"
Cohesion: 0.36
Nodes (1): UserIncomeAnalyticsService

### Community 12 - "Cost Analytics Processing"
Cohesion: 0.38
Nodes (1): UserCostAnalyticsService

### Community 13 - "User Invitations"
Cohesion: 0.25
Nodes (1): UsersController

### Community 14 - "Settlement Controller"
Cohesion: 0.33
Nodes (1): SettlementController

### Community 15 - "Cost Validation DTOs"
Cohesion: 0.33
Nodes (4): AddCostDto, CostItemDto, EditCostDto, FileDto

### Community 17 - "User Analytics Controller"
Cohesion: 0.4
Nodes (1): UserAnalyticsController

### Community 18 - "Email Verification"
Cohesion: 0.4
Nodes (1): VerificationController

### Community 19 - "HTTP Request Logging"
Cohesion: 0.5
Nodes (1): GlobalLoggerMiddleware

### Community 21 - "MongoDB Configuration"
Cohesion: 0.5
Nodes (1): MongooseConfigService

### Community 22 - "Response Transformer"
Cohesion: 0.5
Nodes (1): TransformInterceptor

### Community 23 - "HTTP Exception Filter"
Cohesion: 0.5
Nodes (1): HttpExceptionFilter

### Community 24 - "Income Validation DTOs"
Cohesion: 0.5
Nodes (3): AddIncomeDto, EditIncomeDto, FileDto

### Community 25 - "Banking API Integration"
Cohesion: 0.5
Nodes (1): BankingService

### Community 26 - "House Controller"
Cohesion: 0.5
Nodes (1): HouseController

### Community 27 - "House Service"
Cohesion: 0.5
Nodes (1): HouseService

### Community 28 - "Billing Validation DTOs"
Cohesion: 0.5
Nodes (3): AddBillingDto, BillingFileDto, EditBillingDto

### Community 29 - "JWT Strategy"
Cohesion: 0.5
Nodes (1): JwtStrategy

### Community 30 - "App Icon & PWA Assets"
Cohesion: 0.83
Nodes (4): App Icon / PWA Touch Icon, Blue Stylized Letter B with Circle - Logo Icon, iOS / Web PWA Platform, OzSave Back Project

### Community 31 - "App Module Bootstrap"
Cohesion: 0.67
Nodes (1): AppModule

### Community 32 - "Request Validation Middleware"
Cohesion: 0.67
Nodes (1): ValidateRequestMiddleware

### Community 33 - "MongoDB ID Validation"
Cohesion: 0.67
Nodes (1): ValidateMongoId

### Community 34 - "Settlement Validation DTOs"
Cohesion: 0.67
Nodes (2): AddSettlementDto, EditSettlementDto

### Community 35 - "Auth Validation DTOs"
Cohesion: 0.67
Nodes (2): UserLoginDto, UserSignUpDto

### Community 36 - "Cost Model"
Cohesion: 0.67
Nodes (2): Cost, File

### Community 37 - "Income Model"
Cohesion: 0.67
Nodes (2): File, Income

### Community 38 - "Verification Module"
Cohesion: 0.67
Nodes (1): VerificationModule

### Community 39 - "Verification Validation DTOs"
Cohesion: 0.67
Nodes (2): resendVerificationDto, verifyUserDto

### Community 40 - "Banking Controller"
Cohesion: 0.67
Nodes (1): BankingController

### Community 41 - "Email Controller"
Cohesion: 0.67
Nodes (1): EmailController

### Community 42 - "Billing Model"
Cohesion: 0.67
Nodes (2): Billing, File

### Community 48 - "Database Module"
Cohesion: 1.0
Nodes (1): DatabaseModule

### Community 51 - "Settlement Module"
Cohesion: 1.0
Nodes (1): SettlementModule

### Community 52 - "Settlement Model"
Cohesion: 1.0
Nodes (1): Settlement

### Community 53 - "Auth Module"
Cohesion: 1.0
Nodes (1): AuthModule

### Community 54 - "Cost Module"
Cohesion: 1.0
Nodes (1): CostModule

### Community 55 - "Income Module"
Cohesion: 1.0
Nodes (1): IncomeModule

### Community 56 - "User Analytics Model"
Cohesion: 1.0
Nodes (1): UserAnalytics

### Community 57 - "User Analytics Module"
Cohesion: 1.0
Nodes (1): UserAnalyticsModule

### Community 58 - "Balance Module"
Cohesion: 1.0
Nodes (1): BalanceModule

### Community 59 - "Balance Model"
Cohesion: 1.0
Nodes (1): Balance

### Community 60 - "Verification Model"
Cohesion: 1.0
Nodes (1): Verification

### Community 61 - "Banking Module"
Cohesion: 1.0
Nodes (1): BankingModule

### Community 62 - "Admin Module"
Cohesion: 1.0
Nodes (1): AdminModule

### Community 63 - "Admin Validation DTOs"
Cohesion: 1.0
Nodes (1): InviteUserDto

### Community 64 - "Users Model"
Cohesion: 1.0
Nodes (1): User

### Community 65 - "Users Module"
Cohesion: 1.0
Nodes (1): UsersModule

### Community 66 - "House Module"
Cohesion: 1.0
Nodes (1): HouseModule

### Community 67 - "House Model"
Cohesion: 1.0
Nodes (1): House

### Community 68 - "House Validation DTOs"
Cohesion: 1.0
Nodes (1): AddHouseDto

### Community 69 - "Gemini Module"
Cohesion: 1.0
Nodes (1): GemeniModule

### Community 70 - "Email Module"
Cohesion: 1.0
Nodes (1): EmailModule

### Community 71 - "Billing Module"
Cohesion: 1.0
Nodes (1): BillingModule

### Community 72 - "Cron Module"
Cohesion: 1.0
Nodes (1): CronModule

### Community 73 - "Analytics Model"
Cohesion: 1.0
Nodes (1): Analytics

### Community 74 - "Analytics Module"
Cohesion: 1.0
Nodes (1): AnalyticsModule

### Community 75 - "JWT Auth Guard"
Cohesion: 1.0
Nodes (1): JwtAuthGuard

## Knowledge Gaps
- **55 isolated node(s):** `DatabaseModule`, `SettlementModule`, `Settlement`, `AddSettlementDto`, `EditSettlementDto` (+50 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **Thin community `Gemini AI Financial Insights`** (39 nodes): `GemeniController`, `.constructor()`, `.getSummary()`, `GemeniService`, `.aggregateAnalyticsDocs()`, `.buildFinancialInsightsInput()`, `.buildPrompt()`, `.canUseCachedSummary()`, `.constructor()`, `.ensureMinimumResponseTime()`, `.generateSummary()`, `.generateSummaryFromData()`, `.getActualPeriodData()`, `.getCurrentMonthRange()`, `.getCurrentWeekRange()`, `.getElapsedDaysInRange()`, `.getHistoricalFortnightSnapshot()`, `.getHistoricalMonthSnapshot()`, `.getHistoricalWeekSnapshot()`, `.getIncomeCentsFromAnalyticsDocBySource()`, `.getNextSummaryRunAt()`, `.getPreviousCompletedFortnightRanges()`, `.getPreviousCompletedWeekRanges()`, `.getPreviousThreeMonthRanges()`, `.getRangeDayCount()`, `.getRollingFortnightRange()`, `.getUpcomingBillingCents()`, `.getVariabilityFromHistory()`, `.getVariabilityLabel()`, `.isFinancialInsightsResponse()`, `.isHistoricalComparison()`, `.isPeriodInsight()`, `.parseResponse()`, `.pickTopCategories()`, `.shiftDateByDays()`, `.startOfUtcDay()`, `.toObjectId()`, `gemeni.controller.ts`, `gemeni.service.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Cost & Income Analytics`** (28 nodes): `AnalyticsController`, `.constructor()`, `.getCosts()`, `AnalyticsService`, `.applyCostDelta()`, `.applyIncomeDelta()`, `.assertCents()`, `.buildSevenKeys()`, `.constructor()`, `.dayKeyOf()`, `.dayParts()`, `.get7DaysAnalytics()`, `.maybeCleanupZeroDay()`, `.onCostAdd()`, `.onCostDelete()`, `.onCostEdit()`, `.onIncomeAdd()`, `.onIncomeDelete()`, `.onIncomeEdit()`, `.sameDayKey()`, `.toId()`, `.addSingleCost()`, `.addCost()`, `.addIncome()`, `.deleteIncome()`, `.editIncome()`, `analytics.controller.ts`, `analytics.service.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `User Analytics Dashboard`** (26 nodes): `user-analytics.service.ts`, `UserAnalyticsService`, `.buildCategoryInsights()`, `.buildCostCategoryPie()`, `.buildCostTrends()`, `.buildHouseHealthMeter()`, `.buildIncomeAlerts()`, `.buildIncomeMetrics()`, `.buildIncomeTrends()`, `.buildInsights()`, `.buildSmartAlerts()`, `.constructor()`, `.getCalendarPeriodKeys()`, `.getDashboardBalances()`, `.getFortnightKeys()`, `.getLastNDays()`, `.getMonthKeys()`, `.getPeriodDashboard()`, `.getWeekKeys()`, `.listDayKeys()`, `.money()`, `.parseDayKey()`, `.shiftDayKey()`, `.sumCategoryCentsForKeys()`, `.toDayKey()`, `.toDollars()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Admin User Management`** (19 nodes): `AdminController`, `.constructor()`, `.getInvitedUsers()`, `.handOverControl()`, `.inviteUser()`, `.removeHouseInvitation()`, `.removeUser()`, `.searchUserByNameOrEmail()`, `AdminService`, `.constructor()`, `.dropCollections()`, `.getInvitedUsers()`, `.handoverControl()`, `.removeHouseInvitation()`, `.removeUser()`, `.searchUserByNameOrEmail()`, `.sendHouseInvitation()`, `admin.controller.ts`, `admin.service.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Billing Management`** (17 nodes): `BillingController`, `.addBilling()`, `.constructor()`, `.deleteBilling()`, `.editBilling()`, `.getBillings()`, `.getSingleBilling()`, `BillingService`, `.constructor()`, `.decodeBillingCursor()`, `.deleteBilling()`, `.encodeBillingCursor()`, `.getBillings()`, `.getBillingsCursor()`, `.getSingleBilling()`, `billing.controller.ts`, `billing.service.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Income Tracking`** (16 nodes): `IncomeController`, `.addIncome()`, `.constructor()`, `.deleteIncome()`, `.editIncome()`, `.getIncomeById()`, `.getIncomes()`, `IncomeService`, `.constructor()`, `.decodeCursor()`, `.encodeCursor()`, `.getIncomeById()`, `.getIncomes()`, `.getIncomesCursor()`, `income.controller.ts`, `income.service.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Role-Based Access Control`** (13 nodes): `RolesGuard`, `.canActivate()`, `.constructor()`, `roles.guard.ts`, `users.service.ts`, `UsersService`, `.acceptInvitation()`, `.constructor()`, `.declineInvitation()`, `.findFullUserById()`, `.getHouseInvitations()`, `.getProfile()`, `.leaveHouse()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Income Analytics Processing`** (11 nodes): `user-income-analytics.service.ts`, `UserIncomeAnalyticsService`, `.applyIncomeDelta()`, `.assertCents()`, `.constructor()`, `.dayParts()`, `.onIncomeAdd()`, `.onIncomeDelete()`, `.onIncomeEdit()`, `.sameDayKey()`, `.toId()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Cost Analytics Processing`** (11 nodes): `user-cost-analytics.service.ts`, `UserCostAnalyticsService`, `.applyCostDelta()`, `.assertCents()`, `.constructor()`, `.dayParts()`, `.onCostAdd()`, `.onCostDelete()`, `.onCostEdit()`, `.sameDayKey()`, `.toId()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `User Invitations`** (8 nodes): `users.controller.ts`, `UsersController`, `.acceptInvitation()`, `.constructor()`, `.declineInvitation()`, `.getHouseInvitations()`, `.getProfile()`, `.leaveHouse()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Settlement Controller`** (6 nodes): `SettlementController`, `.constructor()`, `.deleteSettlement()`, `.editSettlement()`, `.settleUp()`, `settlement.controller.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `User Analytics Controller`** (5 nodes): `user-analytics.controller.ts`, `UserAnalyticsController`, `.constructor()`, `.getDashboardBalances()`, `.getPeriodDashboard()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Email Verification`** (5 nodes): `verification.controller.ts`, `VerificationController`, `.constructor()`, `.resendVerification()`, `.verifyUser()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `HTTP Request Logging`** (4 nodes): `GlobalLoggerMiddleware`, `.constructor()`, `.use()`, `globalLogger.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `MongoDB Configuration`** (4 nodes): `MongooseConfigService`, `.constructor()`, `.createMongooseOptions()`, `mongoose-config.service.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Response Transformer`** (4 nodes): `TransformInterceptor`, `.constructor()`, `.intercept()`, `response.interceptor.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `HTTP Exception Filter`** (4 nodes): `HttpExceptionFilter`, `.catch()`, `.constructor()`, `http-exception.filter.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Banking API Integration`** (4 nodes): `BankingService`, `.constructor()`, `.formatAxiosError()`, `banking.service.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `House Controller`** (4 nodes): `HouseController`, `.addHouse()`, `.constructor()`, `house.controller.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `House Service`** (4 nodes): `HouseService`, `.addHouse()`, `.constructor()`, `house.service.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `JWT Strategy`** (4 nodes): `JwtStrategy`, `.constructor()`, `.validate()`, `jwt.strategy.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `App Module Bootstrap`** (3 nodes): `AppModule`, `.configure()`, `app.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Request Validation Middleware`** (3 nodes): `validateRequest.ts`, `ValidateRequestMiddleware`, `.use()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `MongoDB ID Validation`** (3 nodes): `ValidateMongoId`, `.transform()`, `mongodbId.filters.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Settlement Validation DTOs`** (3 nodes): `AddSettlementDto`, `EditSettlementDto`, `settlement.validation.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Auth Validation DTOs`** (3 nodes): `UserLoginDto`, `UserSignUpDto`, `auth.validation.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Cost Model`** (3 nodes): `Cost`, `File`, `cost.model.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Income Model`** (3 nodes): `File`, `Income`, `income.model.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Verification Module`** (3 nodes): `verification.module.ts`, `forwardRef()`, `VerificationModule`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Verification Validation DTOs`** (3 nodes): `verification.validation.ts`, `resendVerificationDto`, `verifyUserDto`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Banking Controller`** (3 nodes): `BankingController`, `.constructor()`, `banking.controller.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Email Controller`** (3 nodes): `EmailController`, `.constructor()`, `email.controller.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Billing Model`** (3 nodes): `Billing`, `File`, `billing.model.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Database Module`** (2 nodes): `DatabaseModule`, `database.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Settlement Module`** (2 nodes): `SettlementModule`, `settlement.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Settlement Model`** (2 nodes): `Settlement`, `settlement.model.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Auth Module`** (2 nodes): `AuthModule`, `auth.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Cost Module`** (2 nodes): `CostModule`, `cost.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Income Module`** (2 nodes): `IncomeModule`, `income.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `User Analytics Model`** (2 nodes): `user-analytics.model.ts`, `UserAnalytics`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `User Analytics Module`** (2 nodes): `user-analytics.module.ts`, `UserAnalyticsModule`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Balance Module`** (2 nodes): `BalanceModule`, `balance.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Balance Model`** (2 nodes): `Balance`, `balance.model.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Verification Model`** (2 nodes): `verification.model.ts`, `Verification`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Banking Module`** (2 nodes): `BankingModule`, `banking.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Admin Module`** (2 nodes): `AdminModule`, `admin.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Admin Validation DTOs`** (2 nodes): `InviteUserDto`, `admin.validation.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Users Model`** (2 nodes): `users.model.ts`, `User`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Users Module`** (2 nodes): `users.module.ts`, `UsersModule`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `House Module`** (2 nodes): `HouseModule`, `house.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `House Model`** (2 nodes): `House`, `house.model.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `House Validation DTOs`** (2 nodes): `AddHouseDto`, `house.validation.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Gemini Module`** (2 nodes): `GemeniModule`, `gemeni.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Email Module`** (2 nodes): `EmailModule`, `email.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Billing Module`** (2 nodes): `BillingModule`, `billing.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Cron Module`** (2 nodes): `CronModule`, `cron.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Analytics Model`** (2 nodes): `Analytics`, `analytics.model.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Analytics Module`** (2 nodes): `AnalyticsModule`, `analytics.module.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `JWT Auth Guard`** (2 nodes): `JwtAuthGuard`, `jwt-auth.guard.ts`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `toCents()` connect `Balance & Settlement Management` to `Cost & Income Analytics`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Why does `IncomeService` connect `Income Tracking` to `Cost & Income Analytics`?**
  _High betweenness centrality (0.014) - this node is a cross-community bridge._
- **Why does `BillingService` connect `Billing Management` to `Balance & Settlement Management`?**
  _High betweenness centrality (0.014) - this node is a cross-community bridge._
- **What connects `DatabaseModule`, `SettlementModule`, `Settlement` to the rest of the system?**
  _55 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Balance & Settlement Management` be split into smaller, more focused modules?**
  _Cohesion score 0.06 - nodes in this community are weakly interconnected._
- **Should `Gemini AI Financial Insights` be split into smaller, more focused modules?**
  _Cohesion score 0.1 - nodes in this community are weakly interconnected._
- **Should `Cost & Income Analytics` be split into smaller, more focused modules?**
  _Cohesion score 0.13 - nodes in this community are weakly interconnected._