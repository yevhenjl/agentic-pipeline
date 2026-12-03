// Format constants shared by the alerts API and the web app (data-model.md#Formats).
// One definition per format: schemas, helpers and tests all read from here.

export const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as const

export const CONDITIONS = ['crossing_up', 'crossing_down'] as const

export const ALERT_STATUSES = ['active', 'triggered', 'cancelled'] as const

/** Level and price: up to 12 integer digits, up to 8 decimals. The value must also be > 0. */
export const DECIMAL_PATTERN = /^(0|[1-9][0-9]{0,11})(\.[0-9]{1,8})?$/

export const TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/** UUID v4, lower case. */
export const ALERT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

/** `<epoch>-<seq>`: 8 characters of [0-9a-z], then a sequence from 0 (no events yet) without leading zeros. */
export const EVENT_ID_PATTERN = /^[0-9a-z]{8}-(0|[1-9][0-9]{0,15})$/

export const NOTE_MAX_LENGTH = 140

/** Control characters (`\p{Cc}`) are not allowed in a note. */
export const CONTROL_CHARACTER_PATTERN = /\p{Cc}/u

/** Inactive (triggered or cancelled) alerts kept per user (FR-023). */
export const MAX_INACTIVE_ALERTS = 100
