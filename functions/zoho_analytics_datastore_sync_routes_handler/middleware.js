const env = require('./env')
const { HttpError } = require('./error')
const { AnalyticsError } = require('./analytics')

const CODELIB_SECRET_KEY_HEADER = 'catalyst-codelib-secret-key'
const PLACEHOLDER_SECRET_KEY = 'CODELIB_FAKE_KEY'

const ANALYTICS_ERROR_CODES_BY_HTTP_STATUS = {
  400: [7003, 7102, 7104, 7507, 7511, 8002, 8004, 8516],
  403: [7301, 8023],
  404: [7103, 7105, 7106, 8016],
  409: [7101, 7111]
}

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} _res
 * @param {import('express').NextFunction} next
 * @returns {void}
 */
const authenticate = (req, _res, next) => {
  const secretKey = req.get(CODELIB_SECRET_KEY_HEADER)

  if (!secretKey || secretKey === PLACEHOLDER_SECRET_KEY || secretKey !== env.codelibSecretKey) {
    next(new HttpError(401, "You don't have permission to perform this operation. Kindly contact your administrator for more details."))
    return
  }

  next()
}

/**
 * @param {AnalyticsError} err
 * @returns {number | undefined}
 */
const httpStatusOfAnalyticsError = (err) => {
  const match = Object.entries(ANALYTICS_ERROR_CODES_BY_HTTP_STATUS)
    .find(([, errorCodes]) => errorCodes.includes(Number(err.errorCode)))

  return match && Number(match[0])
}

/**
 * Client errors raised by Express itself, such as a malformed JSON body, carry their 4xx HTTP status.
 * @param {unknown} err
 * @returns {err is Error & { status: number }}
 */
const isExpressClientError = (err) =>
  err instanceof Error && 'expose' in err && err.expose === true && 'status' in err && typeof err.status === 'number'

/**
 * @param {unknown} err
 * @returns {{ statusCode: number, message: string } | undefined}
 */
const toErrorResponse = (err) => {
  if (err instanceof HttpError) {
    return { statusCode: err.statusCode, message: err.message }
  }

  if (err instanceof AnalyticsError && httpStatusOfAnalyticsError(err)) {
    return { statusCode: httpStatusOfAnalyticsError(err), message: err.errorMessage }
  }

  if (isExpressClientError(err)) {
    return { statusCode: err.status, message: err.message }
  }
}

/**
 * Express treats a middleware as the error handler only when it declares all four parameters.
 * @param {unknown} err
 * @param {import('express').Request} _req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} _next
 * @returns {void}
 */
const handleError = (err, _req, res, _next) => {
  const clientError = toErrorResponse(err)

  if (clientError) {
    res.status(clientError.statusCode).send({ status: 'failure', message: clientError.message })
    return
  }

  console.log('Error :::', err instanceof Error ? err.message : err)
  res.status(500).send({
    status: 'failure',
    message: "We're unable to process your request. Kindly check logs to know more details."
  })
}

module.exports = { authenticate, handleError }
