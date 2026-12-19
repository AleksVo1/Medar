'use strict';
function overviewStage4Enabled(env) {
  return env?.MEDAR_CRM_OVERVIEW_ENABLED === 'true' && env.MEDAR_CRM_OVERVIEW_DISABLED !== 'true';
}
module.exports = {overviewStage4Enabled};
