'use strict';

// Use the same fail-closed gate for the private panel and the Stage 2 API.
function customersStage2Enabled(env) {
  return env?.MEDAR_CRM_CUSTOMERS_ENABLED === 'true' && env.MEDAR_CRM_CUSTOMERS_DISABLED !== 'true';
}
module.exports = {customersStage2Enabled};
