const env = require('./env')

const DATA_STORE_ONLY_COLUMNS = ['CREATORID', 'CREATEDTIME', 'MODIFIEDTIME']
const ANALYTICS_TYPE_BY_DATA_STORE_TYPE = {
  text: 'MULTI_LINE',
  varchar: 'PLAIN',
  date: 'DATE',
  datetime: 'DATE',
  int: 'NUMBER',
  double: 'DECIMAL_NUMBER',
  boolean: 'BOOLEAN',
  bigint: 'NUMBER',
  'foreign key': 'PLAIN',
  'encrypted text': 'PLAIN'
}

class AnalyticsError extends Error {
  /**
   * @param {{ errorCode: number, errorMessage: string }} details
   */
  constructor ({ errorCode, errorMessage }) {
    super(errorMessage)

    this.errorCode = errorCode
    this.errorMessage = errorMessage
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
   * @param {{ method: string, apiPath: string, config?: object }} request
   * @returns {Promise<any>}
   */
  async #callApi ({ method, apiPath, config }) {
    const query = config ? `?CONFIG=${encodeURIComponent(JSON.stringify(config))}` : ''
    const { headers: { Authorization } } = await this.#connections.getConnectionCredentials(env.analyticsConnectionName)
    const headers = { Authorization, 'ZANALYTICS-ORGID': env.orgId }
    const response = await fetch(env.analyticsApiUrl + apiPath + query, { method, headers })

    if (response.status === 204) {
      return {}
    }

    const payload = await response.json().catch(() => ({}))

    if (!response.ok) {
      throw new AnalyticsError(payload.data ?? { errorCode: response.status, errorMessage: response.statusText })
    }

    return payload.data
  }

  /**
   * @returns {Promise<Map<string, string>>} each Analytics table's view id, by table name
   */
  async getViewIdsByTableName () {
    const { views } = await this.#callApi({ method: 'GET', apiPath: `/restapi/v2/workspaces/${env.workspaceId}/views` })

    return new Map(views
      .filter((view) => view.viewType === 'Table')
      .map((view) => [view.viewName, view.viewId]))
  }

  /**
   * Creates the Analytics table with the Data Store table's columns, leaving out the columns only the Data Store keeps.
   * @param {{ tableName: string, dataStoreColumns: Array<{ column_name: string, data_type: string }> }} table
   * @returns {Promise<string>} the new table's view id
   */
  async createTableFor ({ tableName, dataStoreColumns }) {
    const columns = dataStoreColumns
      .filter((column) => !DATA_STORE_ONLY_COLUMNS.includes(column.column_name))
      .map((column) => ({ COLUMNNAME: column.column_name, DATATYPE: ANALYTICS_TYPE_BY_DATA_STORE_TYPE[column.data_type] }))
    const apiPath = `/restapi/v2/workspaces/${env.workspaceId}/tables`
    const { viewId } = await this.#callApi({ method: 'POST', apiPath, config: { tableDesign: { TABLENAME: tableName, COLUMNS: columns } } })

    return String(viewId)
  }

  /**
   * @param {{ viewId: string, columns: object }} row
   * @returns {Promise<void>}
   */
  async addRow ({ viewId, columns }) {
    const apiPath = `/restapi/v2/workspaces/${env.workspaceId}/views/${viewId}/rows`
    await this.#callApi({ method: 'POST', apiPath, config: { columns } })
  }

  /**
   * @param {{ viewId: string, columns: object, criteria: string }} row
   * @returns {Promise<number>} the number of rows updated
   */
  async updateRows ({ viewId, columns, criteria }) {
    const apiPath = `/restapi/v2/workspaces/${env.workspaceId}/views/${viewId}/rows`
    const { updatedRows } = await this.#callApi({ method: 'PUT', apiPath, config: { columns, criteria } })
    return updatedRows
  }

  /**
   * @param {{ viewId: string, rowIds: string[] }} rows ROWIDs must be numeric, as they are placed in the criteria
   * @returns {Promise<number>} the number of rows deleted
   */
  async deleteRowsById ({ viewId, rowIds }) {
    const apiPath = `/restapi/v2/workspaces/${env.workspaceId}/views/${viewId}/rows`
    const { deletedRows } = await this.#callApi({ method: 'DELETE', apiPath, config: { criteria: `ROWID in (${rowIds.join(', ')})` } })
    return deletedRows
  }
}

module.exports = { AnalyticsClient, AnalyticsError, DATA_STORE_ONLY_COLUMNS }
