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

module.exports = { AppError }
