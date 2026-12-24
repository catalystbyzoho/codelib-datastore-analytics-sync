/**
 * An error sent back to the caller with its HTTP status.
 */
class HttpError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} message
   */
  constructor (statusCode, message) {
    super(message)

    this.statusCode = statusCode
  }
}

/**
 * An error in the CodeLib's own setup or input, such as an environment variable that is not set.
 */
class AppError extends Error {
  /**
   * @param {string} message
   */
  constructor (message) {
    super(message)

    this.name = 'AppError'
  }
}

module.exports = { HttpError, AppError }
