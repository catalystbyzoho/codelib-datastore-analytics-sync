const env = require('./env')

class AnalyticsError extends Error {
  /**
   * @param {{ httpStatus: number, errorCode: unknown, errorMessage: string }} details
   */
  constructor ({ httpStatus, errorCode, errorMessage }) {
    super(`Zoho Analytics error ${errorCode}: ${errorMessage}`)

    this.httpStatus = httpStatus
  }
}

/**
 * Calls the Zoho Analytics v2 API for the workspace set by ORG_ID and WORKSPACE_ID,
 * in the data centre set by ZOHO_REGION.
 * The Authorization header ('Zoho-oauthtoken <token>') comes from the Catalyst connection named by
 * ANALYTICS_CONNECTION_NAME. Catalyst keeps the token live, so it is read for every call.
 */
class AnalyticsClient {
  #connections

  /**
   * @param {ReturnType<typeof import('zcatalyst-sdk-node').initialize>} catalystApp
   */
  constructor (catalystApp) {
    this.#connections = catalystApp.connections()
  }

  /**
   * @param {{ method: string, apiPath: string, config?: object, body?: URLSearchParams }} request
   * @returns {Promise<any>}
   */
  async #callApi ({ method, apiPath, config, body }) {
    const query = config ? `?CONFIG=${encodeURIComponent(JSON.stringify(config))}` : ''
    const { headers: { Authorization } } = await this.#connections.getConnectionCredentials(env.analyticsConnectionName)
    const headers = { Authorization, 'ZANALYTICS-ORGID': env.orgId }
    const response = await fetch(env.analyticsApiUrl + apiPath + query, { method, headers, body })

    if (response.status === 204) {
      return {}
    }

    const payload = await response.json().catch(() => ({}))

    if (!response.ok) {
      const { errorCode, errorMessage } = payload.data ?? { errorCode: response.status, errorMessage: response.statusText }
      throw new AnalyticsError({ httpStatus: response.status, errorCode, errorMessage })
    }

    return payload.data
  }

  /**
   * Adds the rows, or updates them where a row with the same ROWID is already in the table.
   * @param {{ viewId: string, rows: Array<Record<string, unknown>> }} rows
   * @returns {Promise<void>}
   */
  async addOrUpdateRows ({ viewId, rows }) {
    const apiPath = `/restapi/v2/workspaces/${env.workspaceId}/views/${viewId}/data`
    const config = { importType: 'updateadd', fileType: 'json', autoIdentify: true, matchingColumns: ['ROWID'] }

    await this.#callApi({ method: 'POST', apiPath, config, body: new URLSearchParams({ DATA: JSON.stringify(rows) }) })
  }
}

module.exports = { AnalyticsClient, AnalyticsError }
