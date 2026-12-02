import mongoose from 'mongoose'
import fs from 'fs/promises'
import path from 'path'
import bcrypt from 'bcryptjs'
import { error, sendError } from '../utils/errors.js'
import PrintStation from '../models/PrintStation.js'
import { signToken } from '../utils/jwt.js'
import * as printingService from '../services/printingService.js'
import * as stationRepo from '../repositories/printStationRepository.js'
import * as jobRepo from '../repositories/printJobRepository.js'
import * as logger from '../utils/logger.js'
import Order from '../models/Order.js'
import AccountTransaction from '../models/AccountTransaction.js'
import Table from '../models/Table.js'
import Tenant from '../models/Tenant.js'
import PrintProfile from '../models/PrintProfile.js'
import { renderLabelPdfBase64, renderReceiptPdfBase64, renderTextPdfBase64 } from '../services/pdfRenderService.js'
import { buildStationAgentLeaseFilter, stationAgentOwnerChanged } from '../services/stationAgentLease.js'
import { resolveUploadDirCandidates } from '../utils/uploads.js'
import { computePaymentSummary } from '../utils/orderFinancial.js'
import { buildCashierReceiptRaw } from '../utils/cashierReceiptRaw.js'

const getDeliveryPaymentLine = (order) => {
  if (String(order?.paymentStatus || '') === 'paid') return 'Ödemesi alındı'
  const plannedStatus = String(order?.deliveryPaymentStatus || '').trim()
  if (plannedStatus === 'already_paid') return 'Ödemesi alındı'
  const plannedLabel = String(order?.deliveryPaymentMethodLabel || order?.deliveryPaymentMethod || '').trim()
  if (plannedStatus === 'pay_on_delivery' && plannedLabel) return plannedLabel
  return ''
}

const loadTenantLogoBuffer = async (tenantId, tenant) => {
  const logoUrl = String(tenant?.settings?.logo?.url || tenant?.logoUrl || '').trim()
  if (!logoUrl) return null
  let preferredName = ''
  try {
    preferredName = path.basename(new URL(logoUrl, 'http://localhost').pathname)
  } catch {
    preferredName = ''
  }
  const fileNames = ['logo.webp', 'logo.png', 'logo.jpg', 'logo.jpeg']
  if (fileNames.includes(preferredName)) {
    fileNames.splice(fileNames.indexOf(preferredName), 1)
    fileNames.unshift(preferredName)
  }
  for (const directory of resolveUploadDirCandidates(`tenant-${tenantId}`)) {
    for (const fileName of fileNames) {
      try {
        return await fs.readFile(path.join(directory, fileName))
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err
      }
    }
  }
  return null
}

const normalizePrinters = (value) => {
  const arr = Array.isArray(value) ? value : []
  const out = []
  for (const p of arr) {
    if (!p) continue
    if (typeof p === 'string') {
      const n = p.trim()
      if (n) out.push(n)
      continue
    }
    const name = String(p?.name || '').trim()
    if (name) out.push(name)
  }
  return out
}

const lastHeartbeatLogAtByStation = new Map()

const buildAbsoluteUrl = (req, p) => {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim()
  if (!host) return String(p || '')
  return `${proto}://${host}${String(p || '')}`
}

const getStationScope = async (stationId) => {
  const st = await PrintStation.findById(stationId).select('_id tenantId system name').lean()
  return st ? { stationId: String(st._id), tenantId: String(st.tenantId), system: String(st.system), stationName: String(st.name || '') } : null
}

const logicalPrinterNameByType = (typeOrCode) => {
  const v = String(typeOrCode || '').trim().toLowerCase()
  if (v === 'label') return 'Etiket Yazıcısı'
  if (v === 'receipt') return 'Fiş Yazıcısı'
  return ''
}

const resolveJobPrinter = async ({ tenantId, system, station, profileId, type, jobMeta }) => {
  const profile = mongoose.isValidObjectId(String(profileId || ''))
    ? await PrintProfile.findOne({ _id: profileId, tenantId, system }).select('printerId options code').lean()
    : null
  if (!profile) return { profile: null, printer: null }

  const stationPrinter = printingService.resolveStationPrinterConfig({
    station,
    jobType: type,
    jobMeta,
    triggerMode: String(jobMeta?.triggerMode || '')
  })
  if (stationPrinter) {
    return { profile, printer: { windowsPrinterName: stationPrinter.windowsPrinterName, isActive: stationPrinter.isActive !== false }, stationPrinter }
  }

  let printer = null
  const printerId = String(profile?.printerId || '').trim()
  if (printerId && mongoose.isValidObjectId(printerId)) {
    const pr = await (await import('../repositories/printPrinterRepository.js')).findByIdAndScope(printerId, tenantId, system)
    if (pr) printer = pr
  }
  if (printer) return { profile, printer, stationPrinter: null }

  return { profile, printer: null, stationPrinter: null }
}

const getJobPdfBase64 = async ({ job, tenantId, system, station }) => {
  const type = String(job?.type || '')
  const profileId = String(job?.profileId || '').trim()
  const profile = mongoose.isValidObjectId(profileId)
    ? await PrintProfile.findOne({ _id: profileId, tenantId, system }).select('options').lean()
    : null
  const profileOptions = profile?.options && typeof profile.options === 'object' ? profile.options : {}
  const stationPrinter = printingService.resolveStationPrinterConfig({
    station,
    jobType: type,
    jobMeta: job?.meta || {},
    triggerMode: String(job?.meta?.triggerMode || '')
  })
  const labelWidthMm = Math.max(20, Number(stationPrinter?.widthMm || profileOptions.widthMm || 60))
  const labelHeightMm = Math.max(20, Number(stationPrinter?.heightMm || profileOptions.heightMm || 40))
  const receiptWidthMm = Math.max(58, Number(stationPrinter?.receiptWidthMm || profileOptions.widthMm || 80))

  if (String(job?.payload?.type || '') === 'pdf_base64') {
    return String(job?.payload?.content || '')
  }

  if (type === 'receipt') {
    const orderId = String(job?.meta?.orderId || '').trim()
    if (job?.meta?.kitchenReceipt === true) {
      const payloadText = String(job?.payload?.content || '')
      return await renderTextPdfBase64({ text: payloadText, widthMm: receiptWidthMm, heightMm: 300, fontSize: 10, marginMm: 4 })
    }
    if (mongoose.isValidObjectId(orderId)) {
      const [tenant, order] = await Promise.all([
        Tenant.findById(tenantId).select('name logoUrl settings').lean(),
        Order.findOne({ _id: orderId, tenantId }).lean()
      ])
      const tableName = order?.tableId
        ? String((await Table.findById(order.tableId).select('name').lean())?.name || order?.tableName || '')
        : String(order?.tableName || '')
      const items = Array.isArray(order?.items) ? order.items.filter(it => it && it.status !== 'cancelled') : []
      const isPackage = String(order?.saleType || '') === 'delivery' || String(order?.servingType || '') === 'package'
      const settings = tenant?.settings && typeof tenant.settings === 'object' ? tenant.settings : {}
      const business = settings.business && typeof settings.business === 'object' ? settings.business : {}
      const isTableOrder = String(order?.saleType || '') === 'table'
      const useDesignedReceipt = String(order?.saleSource || '') === 'quick-sale' || (!isPackage && (isTableOrder || !!tableName))
      const collections = await AccountTransaction.find({
        tenantId,
        orderId: order._id,
        source: 'collection',
        type: 'credit',
        isDeleted: { $ne: true }
      }).select('amount method methodLabel methodName createdAt').lean()
      const collectionEntries = collections.map((entry) => ({
        amount: Number(entry?.amount || 0),
        method: String(entry?.method || 'other'),
        methodLabel: String(entry?.methodLabel || entry?.method || ''),
        methodName: String(entry?.methodName || ''),
        createdAt: entry?.createdAt || null,
        source: 'collection'
      }))
      const financial = computePaymentSummary({ ...order, collectionEntries })
      const paymentDetails = [
        ...(Array.isArray(order?.payments) ? order.payments : []),
        ...collectionEntries
      ]
      return await renderReceiptPdfBase64({
        tenantName: String(useDesignedReceipt
          ? (business.businessName || business.companyName || tenant?.name || '')
          : (tenant?.name || '')),
        logoBuffer: await loadTenantLogoBuffer(tenantId, tenant),
        saleSource: String(order?.saleSource || 'standard'),
        createdAt: order?.createdAt || job?.createdAt,
        receiptNo: String(order?._id || '').slice(-8).toUpperCase(),
        orderNo: order?.orderNo || String(order?._id || ''),
        tableName,
        cashierName: String(order?.createdByName || order?.createdByUserName || ''),
        items,
        totals: useDesignedReceipt
          ? {
              subtotal: financial.total,
              discountTotal: financial.discountTotal,
              grandTotal: financial.netTotal
            }
          : (order?.totals || { grandTotal: order?.netTotal || 0 }),
        paidTotal: financial.paidTotal,
        balanceDue: financial.balanceDue,
        displayBalance: financial.veresiyeTotal,
        paidStatus: useDesignedReceipt
          ? (financial.balanceDue <= 0.01 ? 'paid' : 'unpaid')
          : String(order?.paymentStatus || ''),
        payments: paymentDetails,
        paymentMethod: String(order?.paymentMethod || ''),
        note: String(order?.note || ''),
        discountTotal: financial.discountTotal,
        discountPercent: Number(order?.discountPercent || 0),
        widthMm: receiptWidthMm,
        isTableOrder,
        isPackage,
        customerName: order?.customerName,
        customerPhone: order?.customerPhone,
        customerAddress: order?.customerAddress,
        deliveryNote: order?.deliveryNote || order?.note || '',
        deliveryPaymentLine: getDeliveryPaymentLine(order)
      })
    }
    const payloadText = String(job?.payload?.content || '')
    return await renderTextPdfBase64({ text: payloadText, widthMm: receiptWidthMm, heightMm: 300, fontSize: 10, marginMm: 4 })
  }

  if (type === 'label') {
    const payloadText = String(job?.payload?.content || '')
    const lines = payloadText.split(/\r?\n/g).map(s => s.trim()).filter(Boolean)
    const topText = String(lines[0] || '')
    const productLine = String(lines[1] || '')
    const productText = productLine.replace(/\s+x\d+\s*$/i, '').trim() || productLine
    const amountText = String(lines[2] || '')
    const noteText = String(lines[3] || '')
    const qty = Number(job?.meta?.qty || 1)
    const subtitleText = job?.meta?.quickSaleTableName
      ? `MASA: ${String(job.meta.quickSaleTableName).trim()}`
      : ''
    return await renderLabelPdfBase64({ topText, subtitleText, productText, qty, amountText, noteText, widthMm: labelWidthMm, heightMm: labelHeightMm })
  }

  const payloadText = String(job?.payload?.content || '')
  return await renderTextPdfBase64({ text: payloadText, widthMm: 80, heightMm: 300, fontSize: 10, marginMm: 4 })
}

export const stationAuth = async (req, res) => {
  try {
    const stationId = String(req.params.stationId || '').trim()
    if (!mongoose.isValidObjectId(stationId)) throw error('invalid_request', 'Invalid stationId', 400)
    const secret = String(req.body?.secret || req.body?.stationSecret || req.body?.station_secret || '')
    const agentId = String(req.body?.agentId || '').trim()
    if (!secret) throw error('invalid_request', 'secret zorunlu', 400)
    if (!/^[a-f0-9-]{36}$/i.test(agentId)) throw error('invalid_request', 'agentId zorunlu', 400)
    const st = await PrintStation.findById(stationId)
    if (!st) throw error('not_found', 'İstasyon bulunamadı', 404)
    if (!String(st.secretHash || '').trim()) throw error('station_secret_missing', 'İstasyon secret ayarlı değil', 400)
    const ok = await bcrypt.compare(secret, String(st.secretHash || ''))
    if (!ok) throw error('unauthorized', 'Secret yanlış', 401)
    const now = new Date()
    const ownerChanged = stationAgentOwnerChanged(st.agentOwnerId, agentId)
    const leaseFilter = buildStationAgentLeaseFilter({ stationId: st._id, agentId, now })
    const update = { $set: { agentOwnerId: agentId, agentLeaseAt: now } }
    if (ownerChanged) {
      update.$set.lastHeartbeatAt = null
      update.$set.lastHeartbeatMeta = { hostname: '', version: '', printers: [] }
    }
    const claimed = await PrintStation.findOneAndUpdate(leaseFilter, update, { new: true })
    if (!claimed) throw error('station_agent_conflict', 'Bu istasyon başka bir bilgisayardaki Print Agent tarafından kullanılıyor', 409)
    const token = signToken({ type: 'station', stationId: String(st.id), tenantId: String(st.tenantId), system: String(st.system), agentId })
    res.json({ success: true, token })
  } catch (err) {
    sendError(res, err)
  }
}

export const heartbeat = async (req, res) => {
  try {
    const stationId = String(req.params.stationId || '').trim()
    if (!mongoose.isValidObjectId(stationId)) throw error('invalid_request', 'Invalid stationId', 400)
    const auth = req.stationAuth
    if (!auth || auth.stationId !== stationId) throw error('unauthorized', 'Station token required', 401)
    const scope = { tenantId: auth.tenantId, system: auth.system }
    if (!scope?.tenantId) throw error('not_found', 'İstasyon bulunamadı', 404)
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const nextMeta = {
      printers: normalizePrinters(body.printers),
      hostname: String(body.hostname || ''),
      version: String(body.version || '')
    }
    const update = { lastHeartbeatAt: new Date(), agentLeaseAt: new Date(), lastHeartbeatMeta: nextMeta }
    const st = await PrintStation.findOneAndUpdate(
      { _id: stationId, tenantId: scope.tenantId, system: scope.system, agentOwnerId: auth.agentId },
      { $set: update },
      { new: true }
    )
    if (!st) throw error('not_found', 'İstasyon bulunamadı', 404)
    if (process.env.PRINTING_HEARTBEAT_DEBUG === '1') {
      const key = String(stationId)
      const now = Date.now()
      const last = Number(lastHeartbeatLogAtByStation.get(key) || 0)
      if (now - last >= 60000) {
        lastHeartbeatLogAtByStation.set(key, now)
        logger.info(`[PRINTING_HEARTBEAT] station=${key}`)
      }
    }
    res.json({ success: true })
  } catch (err) {
    sendError(res, err)
  }
}

export const claimNext = async (req, res) => {
  try {
    const stationId = String(req.params.stationId || '').trim()
    if (!mongoose.isValidObjectId(stationId)) throw error('invalid_request', 'Invalid stationId', 400)

    const auth = req.stationAuth
    if (!auth || auth.stationId !== stationId) throw error('unauthorized', 'Station token required', 401)
    const scope = { tenantId: auth.tenantId, system: auth.system }
    if (!scope?.tenantId) throw error('not_found', 'İstasyon bulunamadı', 404)

    const job = await jobRepo.claimNextAssigned(scope.tenantId, scope.system, stationId)
    const jobId = String(job?._id || job?.id || '').trim()
    if (!jobId) {
      if (process.env.PRINTING_CLAIM_DEBUG === '1') {
        logger.info(`[PRINTING_CLAIM] station=${stationId} job=null`)
      }
      res.json({ job: null })
      return
    }

    const filePath = `/api/printing/jobs/${encodeURIComponent(jobId)}/file?stationId=${encodeURIComponent(stationId)}`
    const fileUrl = buildAbsoluteUrl(req, filePath)
    const station = await PrintStation.findById(stationId).select('printers').lean()
    const { profile, printer, stationPrinter } = await resolveJobPrinter({
      tenantId: scope.tenantId,
      system: scope.system,
      station,
      profileId: job.profileId,
      type: job.type,
      jobMeta: job?.meta || {}
    })
    const copies = Math.max(1, Math.min(10, Number(stationPrinter?.copies || job?.meta?.copies || 1)))
    const printerName = String(printer?.windowsPrinterName || '').trim()
    const renderOrderReceiptRaw = job?.type === 'receipt'
      && (job?.meta?.renderOrderReceiptRaw === true || job?.meta?.renderOrderReceiptPdf === true)
    let rawContent = String(job?.payload?.content || '')
    let meta = job?.meta && typeof job.meta === 'object' ? job.meta : {}
    if (renderOrderReceiptRaw) {
      const orderId = String(job?.meta?.orderId || '').trim()
      if (!mongoose.isValidObjectId(orderId)) throw error('invalid_request', 'Receipt orderId is invalid', 400)
      const [tenant, order] = await Promise.all([
        Tenant.findById(scope.tenantId).select('name logoUrl settings').lean(),
        Order.findOne({ _id: orderId, tenantId: scope.tenantId }).lean()
      ])
      if (!order) throw error('not_found', 'Receipt order not found', 404)
      const tableName = order?.tableId
        ? String((await Table.findById(order.tableId).select('name').lean())?.name || order?.tableName || '')
        : String(order?.tableName || '')
      const collections = await AccountTransaction.find({
        tenantId: scope.tenantId,
        orderId: order._id,
        source: 'collection',
        type: 'credit',
        isDeleted: { $ne: true }
      }).select('amount method methodLabel methodName createdAt').lean()
      const collectionEntries = collections.map((entry) => ({
        amount: Number(entry?.amount || 0),
        method: String(entry?.method || 'other'),
        methodLabel: String(entry?.methodLabel || entry?.method || ''),
        methodName: String(entry?.methodName || ''),
        createdAt: entry?.createdAt || null,
        source: 'collection'
      }))
      const financial = computePaymentSummary({ ...order, collectionEntries })
      const paymentDetails = [
        ...(Array.isArray(order?.payments) ? order.payments : []),
        ...collectionEntries
      ]
      const business = tenant?.settings?.business && typeof tenant.settings.business === 'object'
        ? tenant.settings.business
        : {}
      const receipt = {
        saleSource: String(order?.saleSource || 'standard'),
        businessName: String(business.businessName || business.companyName || tenant?.name || 'PENPOS'),
        createdAt: order?.createdAt || job?.createdAt,
        receiptNo: String(order?._id || '').slice(-8).toUpperCase(),
        orderNo: order?.orderNo || String(order?._id || ''),
        tableName,
        cashierName: String(order?.createdByName || order?.createdByUserName || ''),
        items: Array.isArray(order?.items) ? order.items : [],
        totals: { subtotal: financial.total, grandTotal: financial.netTotal },
        paidTotal: financial.paidTotal,
        balanceDue: financial.balanceDue,
        displayBalance: financial.veresiyeTotal,
        payments: paymentDetails,
        paymentMethod: String(order?.paymentMethod || ''),
        paymentStatus: financial.balanceDue <= 0.01 ? 'paid' : 'unpaid',
        discountTotal: financial.discountTotal,
        note: String(order?.note || '')
      }
      const widthMm = Math.max(58, Number(stationPrinter?.receiptWidthMm || profile?.options?.widthMm || 80))
      const logoBuffer = await loadTenantLogoBuffer(scope.tenantId, tenant)
      const rawReceipt = await buildCashierReceiptRaw(receipt, { widthMm, logoBuffer })
      rawContent = rawReceipt.toString('base64')
      meta = { ...meta, rawEncoding: 'base64' }
    }
    logger.info(`[PRINTING_CLAIM] station=${stationId} job=${jobId}`)
    res.json({
      job: {
        id: jobId,
        type: String(job.type || ''),
        createdAt: job.createdAt || null,
        fileUrl,
        payloadType: printingService.normalizePrintJobPayloadType(job?.type, job?.payload?.type),
        rawContent,
        profileId: String(job.profileId || ''),
        printerName,
        copies,
        meta,
        printSettings: {
          printerName,
          copies,
          options: {
            ...(profile?.options && typeof profile.options === 'object' ? profile.options : {}),
            ...(stationPrinter ? {
              widthMm: stationPrinter.widthMm || undefined,
              heightMm: stationPrinter.heightMm || undefined,
              receiptWidthMm: stationPrinter.receiptWidthMm || undefined
            } : {})
          }
        }
      }
    })
  } catch (err) {
    sendError(res, err)
  }
}

export const downloadJobFile = async (req, res) => {
  try {
    const jobId = String(req.params.jobId || '').trim()
    const stationId = String(req.query?.stationId || '').trim()
    if (!mongoose.isValidObjectId(jobId)) throw error('invalid_request', 'Invalid jobId', 400)
    if (!mongoose.isValidObjectId(stationId)) throw error('invalid_request', 'Invalid stationId', 400)

    const job = await (await import('../models/PrintJob.js')).default.findById(jobId).lean()
    if (!job) throw error('not_found', 'Job bulunamadı', 404)
    if (String(job.lockedByStationId || '') !== String(stationId)) throw error('unauthorized', 'Invalid station', 401)

    const scope = await getStationScope(stationId)
    if (!scope?.tenantId) throw error('not_found', 'İstasyon bulunamadı', 404)

    const station = await PrintStation.findById(stationId).select('printers').lean()
    const b64 = await getJobPdfBase64({ job, tenantId: scope.tenantId, system: scope.system, station })
    const buf = Buffer.from(String(b64 || ''), 'base64')
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Cache-Control', 'no-store')
    res.status(200).send(buf)
  } catch (err) {
    sendError(res, err)
  }
}

export const completeJob = async (req, res) => {
  try {
    const jobId = String(req.params.jobId || '').trim()
    if (!mongoose.isValidObjectId(jobId)) throw error('invalid_request', 'Invalid jobId', 400)

    const auth = req.stationAuth
    if (auth?.tenantId && auth?.stationId) {
      const result = await printingService.completeJob(auth.tenantId, auth.system, auth.stationId, jobId)
      res.json({ success: true, ...result })
      return
    }

    const PrintJob = (await import('../models/PrintJob.js')).default
    const job = await PrintJob.findById(jobId).select('lockedByStationId').lean()
    if (!job) throw error('not_found', 'Job bulunamadı', 404)
    const stationId = String(job.lockedByStationId || '').trim()
    if (!mongoose.isValidObjectId(stationId)) throw error('unauthorized', 'Invalid station', 401)

    const scope = await getStationScope(stationId)
    if (!scope?.tenantId) throw error('not_found', 'İstasyon bulunamadı', 404)
    const result = await printingService.completeJob(scope.tenantId, scope.system, stationId, jobId)
    res.json({ success: true, ...result })
  } catch (err) {
    sendError(res, err)
  }
}

export const failJob = async (req, res) => {
  try {
    const jobId = String(req.params.jobId || '').trim()
    if (!mongoose.isValidObjectId(jobId)) throw error('invalid_request', 'Invalid jobId', 400)

    const auth = req.stationAuth
    if (auth?.tenantId && auth?.stationId) {
      const result = await printingService.failJob(auth.tenantId, auth.system, auth.stationId, jobId, req.body || {})
      res.json({ success: true, ...result })
      return
    }

    const PrintJob = (await import('../models/PrintJob.js')).default
    const job = await PrintJob.findById(jobId).select('lockedByStationId').lean()
    if (!job) throw error('not_found', 'Job bulunamadı', 404)
    const stationId = String(job.lockedByStationId || '').trim()
    if (!mongoose.isValidObjectId(stationId)) throw error('unauthorized', 'Invalid station', 401)

    const scope = await getStationScope(stationId)
    if (!scope?.tenantId) throw error('not_found', 'İstasyon bulunamadı', 404)

    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const code = String(body.code || '').trim()
    const message = String(body.message || '').trim()
    const input = { retry: false, error: { code, message } }
    const result = await printingService.failJob(scope.tenantId, scope.system, stationId, jobId, input)
    res.json({ success: true, ...result })
  } catch (err) {
    sendError(res, err)
  }
}
