// Row shapes and table columns for Disbursement and Return Fund records. Shared by
// the Financial module pages and History ▸ Archive so both show — and generate
// certificates from — exactly the same data.

import { formatDate, formatFormalDate } from './dates'

function formatCurrency(value) {
  const n = parseFloat(value) || 0
  return `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// The amount released never changes; the amount spent is that minus what was
// returned (recorded with "Update amount spent").
export function mapDisbursementRow(d) {
  const amountSpent = d.amountSpent ?? d.amount
  const totalReturned = parseFloat(d.totalReturned) || 0
  return {
    id: d.reference,
    date: formatDate(d.createdAt),
    dateIssued: formatFormalDate(d.createdAt), // printed on the receipt form
    recipient: d.name,
    purpose: d.purposeOfFund,
    titleOfActivities: d.titleOfActivities,
    amount: formatCurrency(d.amount),
    amountSpent: formatCurrency(amountSpent),
    sourceOfFund: d.fundCategory?.name ?? '',
    lastEdit: d.lastEdit ?? null,
    details: {
      _id: d.id,
      name: d.name,
      amount: formatCurrency(d.amount),
      released: parseFloat(d.amount) || 0,
      amountSpentValue: parseFloat(amountSpent) || 0,
      amountSpent: formatCurrency(amountSpent),
      totalReturned: totalReturned > 0 ? formatCurrency(totalReturned) : null,
      returnReference: d.autoReturn?.reference ?? null,
      revisedAt: d.autoReturn?.revisedAt ?? null,
      canRecordAmountSpent: Boolean(d.canRecordAmountSpent),
      purposeOfFund: d.purposeOfFund,
      titleOfActivities: d.titleOfActivities,
      sourceOfFundName: d.fundCategory?.name ?? '',
      fundCategoryId: d.fundCategory?.id ?? '',
      disbursedBy: d.disbursedBy,
      disbursedByPosition: d.disbursedByPosition,
      approvedBy: d.approvedBy,
      approvedByPosition: d.approvedByPosition,
      receivedBy: d.receivedBy,
      receivedByPosition: d.receivedByPosition,
    },
  }
}

// References look like DIS-2026-11-30-3: the date recorded, then a number
// that restarts each month (backend generateReference).
export const REFERENCE_NOTE = 'The last number counts records within the month.'

export const disbursementColumns = [
  { key: 'id', label: 'Reference' },
  { key: 'date', label: 'Date' },
  { key: 'recipient', label: 'Recipient' },
  { key: 'purpose', label: 'Purpose of Fund' },
  { key: 'titleOfActivities', label: 'Title of Activities' },
  { key: 'amount', label: 'Amount' },
  { key: 'amountSpent', label: 'Amount Spent' },
  { key: 'sourceOfFund', label: 'Source of Fund' },
  { key: 'lastEdited', label: 'Last Edited' },
  { key: 'actions', label: 'Action' },
]

// A Return Fund created with its disbursement stays at ₱0 until the amount
// spent is recorded; there's no receipt to download for it until then.
export function mapReturnFundRow(rf) {
  const nothingReturnedYet = rf.autoForDisbursementId != null && !(parseFloat(rf.amount) > 0)
  return {
    id:               rf.reference,
    date:             formatDate(rf.createdAt),
    dateIssued:       formatFormalDate(rf.createdAt), // printed on the receipt form
    returnedBy:       rf.receivedFrom,
    reason:           rf.disbursement?.purposeOfFund ?? '',
    titleOfActivities: rf.disbursement?.titleOfActivities ?? '',
    amount:           nothingReturnedYet ? 'Nothing returned yet' : formatCurrency(rf.amount),
    sourceOfFund:     rf.disbursement?.fundCategory?.name ?? '',
    lastEdit:         rf.lastEdit ?? null,
    details: {
      _id:            rf.id,
      disbursementId: rf.disbursementId,
      disbursementReference: rf.disbursement?.reference ?? '',
      nothingReturnedYet,
      revisedAt:      rf.revisedAt ?? null,
      receivedFrom:   rf.receivedFrom,
      amount:         formatCurrency(rf.amount),
      purposeOfFund:  rf.disbursement?.purposeOfFund ?? '',
      titleOfActivities: rf.disbursement?.titleOfActivities ?? '',
      sourceOfFundName: rf.disbursement?.fundCategory?.name ?? '',
      refundedBy:     rf.refundedBy,
      refundedByPosition: rf.refundedByPosition,
      receivedBy:     rf.receivedBy,
      receivedByPosition: rf.receivedByPosition,
      auditedBy:      rf.auditedBy,
      auditedByPosition: rf.auditedByPosition,
      approvedBy:     rf.approvedBy,
      approvedByPosition: rf.approvedByPosition,
    },
  }
}

export const returnFundColumns = [
  { key: 'id',               label: 'Reference'           },
  { key: 'date',             label: 'Date'                },
  { key: 'returnedBy',       label: 'Returned By'         },
  { key: 'reason',           label: 'Purpose of Fund'     },
  { key: 'titleOfActivities', label: 'Title of Activities' },
  { key: 'amount',           label: 'Amount'              },
  { key: 'sourceOfFund',     label: 'Source of Fund'      },
  { key: 'lastEdited',       label: 'Last Edited'         },
  { key: 'actions',          label: 'Action'              },
]


// Fund Report — same columns, rows and formatting as the Financial module's
// Fund Report: an "Overall Total Fund" row first, then each category.
export const fundReportColumns = [
  { key: 'name',       label: 'Category'   },
  { key: 'percentage', label: 'Percentage' },
  { key: 'total',      label: 'Total'      },
  { key: 'disbursed',  label: 'Disbursed'  },
  { key: 'returned',   label: 'Returned'   },
  { key: 'remaining',  label: 'Remaining'  },
]

function parseCurrency(value) {
  return parseFloat(String(value).replace(/[^0-9.-]/g, '')) || 0
}

// Fund Report order: highest percentage first, the Turnover Fund (a fixed
// amount, no percentage) after the regular categories.
export function sortCategoriesByPercentage(categories) {
  return [...categories].sort((a, b) =>
    (a.isTurnoverFund ? 1 : 0) - (b.isTurnoverFund ? 1 : 0)
    || (parseFloat(b.percentage) || 0) - (parseFloat(a.percentage) || 0)
  )
}

export function buildFundReportRows(categories) {
  const records = sortCategoriesByPercentage(categories).map(cat => ({
    rowKey:         String(cat.id),
    name:           cat.name,
    isTurnoverFund: cat.isTurnoverFund,
    percentage:     cat.isTurnoverFund ? '—' : `${parseFloat(cat.percentage) || 0}%`,
    total:          formatCurrency(cat.allocatedAmount),
    disbursed:      formatCurrency(cat.totalDisbursed),
    returned:       formatCurrency(cat.totalReturned),
    remaining:      formatCurrency(cat.availableFund),
  }))
  const sum = key => records.reduce((acc, r) => acc + parseCurrency(r[key]), 0)
  return [
    ...records,
    {
      rowKey: 'overall', name: 'Overall Total Fund', percentage: '100%',
      total: formatCurrency(sum('total')), disbursed: formatCurrency(sum('disbursed')),
      returned: formatCurrency(sum('returned')), remaining: formatCurrency(sum('remaining')),
      isSummary: true,
    },
  ]
}