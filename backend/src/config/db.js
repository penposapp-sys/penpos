import dotenv from 'dotenv'
import mongoose from 'mongoose'
import * as logger from '../utils/logger.js'
import User from '../models/User.js'
import Reservation from '../models/Reservation.js'
import Order from '../models/Order.js'
import CallAgentTokenSession from '../models/CallAgentTokenSession.js'

dotenv.config()

let transactionsSupported = false

const syncUserIndexes = async () => {
  try {
    const collection = mongoose.connection.db.collection('users')
    const indexes = await collection.indexes()
    const legacyEmailUnique = indexes.find((idx) => idx.unique && idx.key && idx.key.email === 1 && Object.keys(idx.key).length === 1)
    if (legacyEmailUnique) {
      await collection.dropIndex(legacyEmailUnique.name)
      logger.info(`Dropped legacy users index: ${legacyEmailUnique.name}`)
    }
    const legacyTenantUsername = indexes.find((idx) => idx.name === 'tenantId_1_username_1' && !idx.partialFilterExpression)
    if (legacyTenantUsername) {
      await collection.dropIndex(legacyTenantUsername.name)
      logger.info(`Dropped legacy users index: ${legacyTenantUsername.name}`)
    }
    const staleEmailSystemType = indexes.find((idx) =>
      idx.name === 'email_1_systemType_1' &&
      idx.partialFilterExpression?.email?.$type !== 'string'
    )
    if (staleEmailSystemType) {
      await collection.dropIndex(staleEmailSystemType.name)
      logger.info(`Dropped stale users index: ${staleEmailSystemType.name}`)
    }
    const staleEmailRegionSystemType = indexes.find((idx) =>
      idx.name === 'email_1_regionSystemType_1' &&
      idx.partialFilterExpression?.email?.$type !== 'string'
    )
    if (staleEmailRegionSystemType) {
      await collection.dropIndex(staleEmailRegionSystemType.name)
      logger.info(`Dropped stale users index: ${staleEmailRegionSystemType.name}`)
    }
    await User.syncIndexes()
  } catch (err) {
    logger.warn('User index sync failed', err?.message || String(err))
  }
}

const syncReservationSlotIndex = async () => {
  const collection = mongoose.connection.db.collection('reservations')
  await Reservation.createIndexes()
  const indexes = await collection.indexes()
  const legacyIndex = indexes.find((index) => index.name === 'reservation_table_slot_unique')
  if (legacyIndex) {
    await collection.dropIndex(legacyIndex.name)
    logger.info('Dropped legacy reservation slot index')
  }
}

const syncQuickSaleRequestIndex = async () => {
  await Order.collection.createIndex(
    { tenantId: 1, branchId: 1, quickSaleRequestId: 1 },
    { unique: true, partialFilterExpression: { quickSaleRequestId: { $type: 'string' } } }
  )
}

const removeCallAgentTokenExpiryIndex = async () => {
  const collection = mongoose.connection.db.collection('call_agent_token_sessions')
  const indexes = await collection.indexes()
  const expiryIndex = indexes.find((index) => index.key?.refreshExpiresAt === 1 && Number.isFinite(index.expireAfterSeconds))
  if (expiryIndex) {
    await collection.dropIndex(expiryIndex.name)
    logger.info(`Dropped call-agent session expiry index: ${expiryIndex.name}`)
  }
  await CallAgentTokenSession.createIndexes()
}

export const connectDB = async () => {
  const uri = (process.env.MONGODB_URI || process.env.MONGO_URI || '').trim()
  try {
    if (!uri) {
      throw new Error('MONGODB_URI is not configured')
    }
    await mongoose.connect(uri)
    logger.info('MongoDB connected', {
      readyState: mongoose.connection.readyState,
      host: mongoose.connection.host || null,
      name: mongoose.connection.name || null,
      port: mongoose.connection.port || null,
      nodeEnv: process.env.NODE_ENV || null
    })
    await syncUserIndexes()
    await syncReservationSlotIndex()
    await syncQuickSaleRequestIndex()
    await removeCallAgentTokenExpiryIndex()
    try {
      const admin = mongoose.connection.db.admin()
      let info
      try {
        info = await admin.command({ hello: 1 })
      } catch {
        info = await admin.command({ isMaster: 1 })
      }
      const isReplicaSet = !!info.setName
      transactionsSupported = isReplicaSet
      logger.info(`MongoDB transactionsSupported=${transactionsSupported}`)
    } catch (e) {
      logger.warn('MongoDB replica set detection failed', e.message)
      transactionsSupported = false
    }
  } catch (err) {
    logger.error('MongoDB connection failed', err.message)
    throw err
  }
}

export const isMongoTransactionsSupported = () => transactionsSupported
