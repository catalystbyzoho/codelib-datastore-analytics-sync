const { AppError } = require('./error')

const ZOHO_DOMAIN_BY_REGION = {
  us: 'zoho.com',
  eu: 'zoho.eu',
  in: 'zoho.in',
  au: 'zoho.com.au',
  jp: 'zoho.jp',
  cn: 'zoho.com.cn',
  ca: 'zohocloud.ca',
  sa: 'zoho.sa'
}

/**
 * @param {string} region
 * @returns {string}
 */
const analyticsApiUrlFor = (region) => {
  if (!Object.hasOwn(ZOHO_DOMAIN_BY_REGION, region)) {
    throw new AppError(`Unknown Zoho region '${region}'. Set ZOHO_REGION to one of: ${Object.keys(ZOHO_DOMAIN_BY_REGION).join(', ')}.`)
  }

  return `https://analyticsapi.${ZOHO_DOMAIN_BY_REGION[region]}`
}

module.exports = { analyticsApiUrlFor }
