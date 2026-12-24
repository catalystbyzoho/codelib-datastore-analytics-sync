const { HttpError } = require('./error')

/**
 * @typedef {{ type: 'string' | 'number', required: boolean, pattern: RegExp, maxLength: number }} FieldRule
 */

/**
 * @param {string} fieldName
 * @param {unknown} value
 * @param {FieldRule} rule
 * @returns {void}
 */
const validateField = (fieldName, value, { type, pattern, maxLength }) => {
  if (typeof value !== type) {
    throw new HttpError(400, `'${fieldName}' must be a ${type}.`)
  }

  if (String(value).length > maxLength) {
    throw new HttpError(400, `'${fieldName}' must be at most ${maxLength} characters.`)
  }

  if (!pattern.test(String(value))) {
    throw new HttpError(400, `'${fieldName}' is invalid.`)
  }
}

/**
 * Returns each field that is present as a string; an optional field that is missing is left out.
 * @param {Record<string, unknown> | undefined} source
 * @param {Record<string, FieldRule>} fieldRules
 * @returns {Record<string, string>}
 */
const validateFields = (source, fieldRules) => {
  /** @type {Record<string, string>} */
  const fields = {}

  for (const [fieldName, rule] of Object.entries(fieldRules)) {
    const value = source?.[fieldName]

    if (value === undefined || value === null || value === '') {
      if (rule.required) {
        throw new HttpError(400, `'${fieldName}' cannot be empty.`)
      }

      continue
    }

    validateField(fieldName, value, rule)
    fields[fieldName] = String(value)
  }

  return fields
}

module.exports = { validateFields }
