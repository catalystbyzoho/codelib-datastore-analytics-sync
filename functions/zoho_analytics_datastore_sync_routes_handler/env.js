const { AppError } = require('./error')
const { analyticsApiUrlFor } = require('./dc')

/**
 * @param {string} name
 * @returns {string}
 */
const readEnv = (name) => {
  const value = process.env[name]

  if (!value) {
    throw new AppError(`Environment variable '${name}' is not set.`)
  }

  return value
}

module.exports = {
  analyticsApiUrl: analyticsApiUrlFor(readEnv('ZOHO_REGION')),
  analyticsConnectionName: readEnv('ANALYTICS_CONNECTION_NAME'),
  orgId: readEnv('ORG_ID'),
  workspaceId: readEnv('WORKSPACE_ID'),
  codelibSecretKey: readEnv('CODELIB_SECRET_KEY')
}
