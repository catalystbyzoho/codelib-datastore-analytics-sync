'use strict'

const express = require('express')
const catalyst = require('zcatalyst-sdk-node')

const { HttpError } = require('./error')
const { authenticate, handleError } = require('./middleware')
const { validateFields } = require('./request')
const { AnalyticsClient } = require('./analytics')
const { startTableImport } = require('./table-import')

/** @type {import('./request').FieldRule} */
const TABLE_NAME_FIELD = { type: 'string', required: true, pattern: /^[A-Za-z0-9_]+$/, maxLength: 100 }
/** @type {import('./request').FieldRule} */
const ROW_ID_FIELD = { type: 'string', required: true, pattern: /^[0-9]+$/, maxLength: 19 }
/** @type {import('./request').FieldRule} */
const ROW_ACTION_FIELD = { type: 'string', required: true, pattern: /^(insert|update|delete)$/i, maxLength: 6 }

/**
 * @typedef {ReturnType<typeof catalyst.initialize>} CatalystApp
 * @typedef {{ catalystApp: CatalystApp, analyticsClient: AnalyticsClient, viewId: string, tableName: string, rowId: string }} RowSync
 */

/**
 * @param {{ catalystApp: CatalystApp, tableName: string }} table
 * @returns {Promise<void>}
 */
const assertDataStoreTableExists = async ({ catalystApp, tableName }) => {
  const tables = await catalystApp.datastore().getAllTables()

  if (!tables.some((table) => table.toJSON().table_name.trim() === tableName)) {
    throw new HttpError(404, 'No such Table with the given name exists')
  }
}

/**
 * @param {{ analyticsClient: AnalyticsClient, tableName: string }} table
 * @returns {Promise<string>} the view id of the Analytics table with the same name
 */
const findAnalyticsViewId = async ({ analyticsClient, tableName }) => {
  const viewId = (await analyticsClient.getViewIdsByTableName()).get(tableName)

  if (!viewId) {
    throw new HttpError(404, `No Analytics table named ${tableName}. Run /import for it first.`)
  }

  return viewId
}

/**
 * @param {RowSync} rowSync
 * @returns {Promise<string>} the response message
 */
const deleteRowInAnalytics = async ({ analyticsClient, viewId, rowId }) => {
  const deletedRows = await analyticsClient.deleteRowsById({ viewId, rowIds: [rowId] })

  if (deletedRows === 0) {
    throw new HttpError(404, 'Cannot find the row in Analytics.')
  }

  return 'The specific row got successfully deleted in Analytics.'
}

/**
 * Adds the Data Store row to Analytics, or updates the Analytics row with the same ROWID.
 * @param {RowSync & { action: 'insert' | 'update' }} rowSync
 * @returns {Promise<string>} the response message
 */
const copyRowToAnalytics = async ({ catalystApp, analyticsClient, viewId, tableName, rowId, action }) => {
  const row = await catalystApp.datastore().table(tableName).getRow(rowId)

  if (!row) {
    throw new HttpError(400, 'Row not found! Please check whether the given rowId is valid.')
  }

  if (action === 'insert') {
    await analyticsClient.addRow({ viewId, columns: row })
    return 'The specific row got successfully created in Analytics.'
  }

  const updatedRows = await analyticsClient.updateRows({ viewId, columns: row, criteria: `ROWID = ${rowId}` })

  if (updatedRows === 0) {
    throw new HttpError(404, 'Cannot find the row in Analytics.')
  }

  return 'The specific row got successfully updated in Analytics.'
}

const app = express()
app.use(express.json())
app.use(authenticate)

app.post('/import', async (req, res) => {
  const { tableName } = validateFields(req.body, { tableName: TABLE_NAME_FIELD })
  const catalystApp = catalyst.initialize(req)
  await assertDataStoreTableExists({ catalystApp, tableName })
  await startTableImport({ catalystApp, tableName })

  res.status(200).send({
    status: 'success',
    message: 'Successfully initiated bulk import to Analytics, and it will be reflected in sometime. Check the logs for more details.'
  })
})

app.post('/row', async (req, res) => {
  const { tableName, rowId, action } = validateFields(req.body, { tableName: TABLE_NAME_FIELD, rowId: ROW_ID_FIELD, action: ROW_ACTION_FIELD })
  const catalystApp = catalyst.initialize(req)
  await assertDataStoreTableExists({ catalystApp, tableName })

  const analyticsClient = new AnalyticsClient(catalystApp)
  const rowSync = { catalystApp, analyticsClient, viewId: await findAnalyticsViewId({ analyticsClient, tableName }), tableName, rowId }
  const rowAction = action.toLowerCase()
  const message = rowAction === 'delete'
    ? await deleteRowInAnalytics(rowSync)
    : await copyRowToAnalytics({ ...rowSync, action: rowAction })

  res.status(200).send({ status: 'success', message })
})

app.use((_req, res) => {
  res.status(404).send({
    status: 'failure',
    message: "We couldn't find the requested url."
  })
})

app.use(handleError)

module.exports = app
