// Cloud Functions for the Optical CRM.

// Phase 1: first-time setup, PIN sign-in, users and devices.
export { loginOptions, pinLogin, sessionInfo, unlock, lockApp, linkEmail, setupShop, claimSuperAdmin, saveUser, removeDevice } from './auth.js';

// Phases 3 and 4: bills, stock, daily totals, repeating expenses and backup.
export { createInvoice, collectPayment, cancelInvoice, createLensOrder } from './sales.js';
// Card machines (Paytm, Pine Labs).
export { machineStart, machineStatus, machineStop, machineResolve, machineSweep } from './machinePay.js';
export { deleteCustomer } from './customers.js';
export { stockMove } from './stock.js';
export { importItems } from './itemImport.js';
export { nightly, rebuildTotals } from './jobs.js';

// Phase 5: WhatsApp.

export { dailyReminders } from './reminders.js';
export { whatsappWebhook } from './webhook.js';
export { onEyeExamCreated, onEyeExamChanged, onCustomerWritten, onLensOrderReady } from './triggers.js';
export { runRemindersNow, sendReminderNow, retryMessage, sendBill, sendBalanceReminder, sendReply } from './callables.js';
export { sendEyeReport } from './eyeReport.js';
