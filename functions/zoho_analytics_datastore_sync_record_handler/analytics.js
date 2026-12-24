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
      throw new Error(`Zoho Analytics error ${errorCode}: ${errorMessage}`)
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
   * Creates the Analytics table with the Data Store table's columns, as /import does,
   * leaving out the columns only the Data Store keeps.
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
   * Adds the rows, or updates them where a row with the same ROWID is already in the table.
   * @param {{ viewId: string, rows: Array<Record<string, unknown>> }} rows
   * @returns {Promise<void>}
   */
  async addOrUpdateRows ({ viewId, rows }) {
    const apiPath = `/restapi/v2/workspaces/${env.workspaceId}/views/${viewId}/data`
    const config = { importType: 'updateadd', fileType: 'json', autoIdentify: true, matchingColumns: ['ROWID'] }

    await this.#callApi({ method: 'POST', apiPath, config, body: new URLSearchParams({ DATA: JSON.stringify(rows) }) })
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

module.exports = { AnalyticsClient, DATA_STORE_ONLY_COLUMNS }
