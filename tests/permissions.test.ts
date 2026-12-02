import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  GRANTABLE_PERMISSIONS,
  SUPERADMIN_ONLY,
  cleanPermissions,
  combinePermissions,
  effectivePermissions,
  hasPermission,
  isAdminRole,
  normalizeRole,
} from '../utils/permissions.js'

describe('roles and permissions', () => {
  it('normalizes unknown roles to user', () => {
    assert.equal(normalizeRole(undefined), 'user')
    assert.equal(normalizeRole('root'), 'user')
    assert.equal(normalizeRole('admin'), 'admin')
    assert.ok(isAdminRole('superadmin') && isAdminRole('admin') && !isAdminRole('user'))
  })

  it('super admin can do everything; admin only what was granted; users nothing', () => {
    assert.ok(hasPermission('superadmin', [], 'users.delete'))
    assert.ok(hasPermission('admin', ['users.view'], 'users.view'))
    assert.ok(!hasPermission('admin', ['users.view'], 'users.delete'))
    // a normal user with a tampered permissions list still gets nothing
    assert.ok(!hasPermission('user', ['users.delete'], 'users.delete'))
    assert.ok(!hasPermission(undefined, ['users.delete'], 'users.delete'))
  })

  it('never grants super-admin-only powers to an admin', () => {
    const effective = effectivePermissions('admin', ['users.view', 'admins.manage', 'logs.view', 'bogus'])
    assert.deepEqual(effective, ['users.view'])
    for (const p of SUPERADMIN_ONLY) assert.ok(!(GRANTABLE_PERMISSIONS as string[]).includes(p))
  })

  it('combines role permissions with extras, de-duplicated and cleaned', () => {
    assert.deepEqual(
      combinePermissions(['posts.view', 'posts.moderate'], ['posts.view', 'users.view', 'roles.manage', 'x']),
      ['posts.view', 'posts.moderate', 'users.view']
    )
    assert.deepEqual(cleanPermissions('nope'), [])
    // super-admin-only powers can never come from a custom role
    assert.deepEqual(combinePermissions(['logs.view', 'admins.manage'], []), [])
  })

  it('expands the full list for a super admin', () => {
    const effective = effectivePermissions('superadmin', [])
    for (const p of [...GRANTABLE_PERMISSIONS, ...SUPERADMIN_ONLY]) assert.ok(effective.includes(p))
    assert.deepEqual(effectivePermissions('user', ['users.view']), [])
  })
})
