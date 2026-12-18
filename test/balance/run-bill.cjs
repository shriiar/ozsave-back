// Runs the server's own bill job for ONE bill, against the ozsave-test database (built server in dist/).
// Used by run.mjs: node test/balance/run-bill.cjs <billId>  (needs `nest build` first; yarn start:test does it)
process.env.NODE_ENV = 'stg';
process.env.DATABASE_NAME = 'ozsave-test';
process.env.TEST_LOGIN = 'true';
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const req = (p) => require(path.join(ROOT, 'node_modules', p));
(async () => {
    const { NestFactory } = req('@nestjs/core');
    const { getModelToken } = req('@nestjs/mongoose');
    const moment = req('moment-timezone');
    const { AppModule } = require(path.join(ROOT, 'dist/app.module'));
    const { CronBillingService } = require(path.join(ROOT, 'dist/modules/cron/services/cron-billing.service'));
    const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
    const conn = app.get(req('@nestjs/mongoose').getConnectionToken());
    if (conn.db.databaseName !== 'ozsave-test') throw new Error('Refusing: not ozsave-test');
    const Billing = app.get(getModelToken('Billing'));
    const bill = await Billing.findById(process.argv[2]);
    if (!bill) throw new Error('no such bill');
    await app.get(CronBillingService).processSingleBilling(bill, moment.tz('UTC').startOf('day'));
    await app.close();
    process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
