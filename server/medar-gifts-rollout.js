'use strict';

function giftsStage3Enabled(env) {
  return env?.MEDAR_CRM_GIFTS_ENABLED === 'true' && env.MEDAR_CRM_GIFTS_DISABLED !== 'true';
}
module.exports = {giftsStage3Enabled};
