import mongoose from 'mongoose'

const pushDeviceSchema = new mongoose.Schema(
  {
    token: { type: String, required: true },
    platform: { type: String, enum: ['android', 'ios', 'web', 'unknown'], default: 'unknown' },
    deviceId: { type: String, default: '' },
    appVersion: { type: String, default: '' },
    lastSeenAt: { type: Date, default: Date.now },
    disabledAt: { type: Date, default: null }
  },
  { _id: false }
)

const userSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', default: null },
  branchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', default: null },
  branchIds: { type: [mongoose.Schema.Types.ObjectId], ref: 'Branch', default: [] },
  accessibleBranchIds: { type: [mongoose.Schema.Types.ObjectId], ref: 'Branch', default: [] },
  accessibleTenantIds: { type: [mongoose.Schema.Types.ObjectId], ref: 'Tenant', default: [] },
  regionSystemType: { type: String, enum: ['anaokulu'], default: null },
  creatorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  systemType: { type: String, enum: ['kermes', 'kantin', 'anaokulu'], default: null },
  name: { type: String, required: true },
  username: {
    type: String,
    default: undefined,
    set: (v) => {
      const s = String(v ?? '').trim().toLowerCase()
      return s ? s : undefined
    },
    validate: {
      validator: (v) => {
        if (v === null || v === undefined || v === '') return true
        return /^[a-z0-9._-]{3,24}$/.test(String(v))
      },
      message: 'Invalid username'
    }
  },
  email: {
    type: String,
    required: function () {
      return !(this.role === 'staff' && this.systemType === 'kermes')
    },
    index: true,
    set: (v) => {
      const email = String(v || '').trim().toLowerCase()
      return email || undefined
    }
  },
  phone: { type: String, default: '' },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['superadmin', 'platform_admin', 'tenant_admin', 'staff', 'anaokulu_region_admin'], required: true },
  active: { type: Boolean, default: true },
  isActive: { type: Boolean, default: true },
  isDeleted: { type: Boolean, default: false, index: true },
  deletedAt: { type: Date, default: null },
  status: { type: String, default: 'active', index: true },
  permissions: { type: [String], default: [] },
  pushDevices: { type: [pushDeviceSchema], default: [] },
  resetPasswordToken: { type: String, default: null, index: true },
  resetPasswordExpires: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now }
})

userSchema.index({ email: 1, systemType: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' }, systemType: { $type: 'string' } } })
userSchema.index({ email: 1, regionSystemType: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' }, regionSystemType: { $type: 'string' } } })
userSchema.index({ tenantId: 1, email: 1 })
userSchema.index(
  { tenantId: 1, username: 1 },
  {
    unique: true,
    partialFilterExpression: {
      tenantId: { $type: 'objectId' },
      username: { $type: 'string' }
    }
  }
)
userSchema.index({ tenantId: 1, isActive: 1 })
userSchema.index({ tenantId: 1, isDeleted: 1, status: 1 })
userSchema.index({ tenantId: 1, branchId: 1 })
userSchema.index({ tenantId: 1, branchIds: 1 })
userSchema.index({ tenantId: 1, accessibleBranchIds: 1 })
userSchema.index({ accessibleTenantIds: 1 })
userSchema.index({ tenantId: 1, role: 1 })
userSchema.index({ role: 1, regionSystemType: 1 })

export default mongoose.model('User', userSchema)
