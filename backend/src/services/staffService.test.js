import assert from 'node:assert/strict'
import test from 'node:test'
import User from '../models/User.js'
import { normalizeStaffIdentity } from './staffService.js'

test('Kermes staff can be created with username and no email', () => {
  assert.deepEqual(
    normalizeStaffIdentity({ systemType: 'kermes', username: '  Garson.1  ' }),
    { email: undefined, username: 'garson.1' }
  )
})

test('Kermes staff creation requires a username', () => {
  assert.throws(
    () => normalizeStaffIdentity({ systemType: 'kermes' }),
    (err) => err.payload?.error === 'username_required'
  )
})

test('Non-Kermes staff still require an email', () => {
  assert.throws(
    () => normalizeStaffIdentity({ systemType: 'kantin', username: 'garson1' }),
    (err) => err.payload?.error === 'email_required'
  )
})

test('Kermes staff email remains validated when provided', () => {
  assert.throws(
    () => normalizeStaffIdentity({ systemType: 'kermes', username: 'garson1', email: 'not-an-email' }),
    (err) => err.payload?.error === 'invalid_email'
  )
})

test('User model allows Kermes staff without email', () => {
  const user = new User({ name: 'Garson', passwordHash: 'hash', role: 'staff', systemType: 'kermes' })
  assert.equal(user.validateSync(), undefined)
})

test('User model still requires email outside Kermes staff accounts', () => {
  const user = new User({ name: 'Personel', passwordHash: 'hash', role: 'staff', systemType: 'kantin' })
  assert.ok(user.validateSync()?.errors.email)
})

test('Unique email indexes exclude users without email', () => {
  const indexes = User.schema.indexes()
  for (const scope of ['systemType', 'regionSystemType']) {
    const index = indexes.find(([keys]) => keys.email === 1 && keys[scope] === 1)
    assert.equal(index?.[1]?.partialFilterExpression?.email?.$type, 'string')
  }
})
