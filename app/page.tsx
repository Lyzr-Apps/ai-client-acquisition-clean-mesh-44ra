'use client'

import React, { useState, useCallback, useRef, useEffect } from 'react'
import { callAIAgent, uploadFiles } from '@/lib/aiAgent'
import { Spinner } from '@/components/ui/spinner'
import {
  FiHome, FiUpload, FiUsers, FiMail, FiSend, FiMessageSquare,
  FiTarget, FiCheckCircle, FiAlertCircle, FiXCircle,
  FiChevronDown, FiChevronRight, FiChevronLeft,
  FiBarChart2, FiTrendingUp, FiCalendar, FiClock,
  FiCopy, FiCheck, FiPlus, FiTrash2, FiSearch,
  FiBell, FiUser, FiArrowRight, FiActivity, FiZap
} from 'react-icons/fi'

// ─── Agent IDs ───
const LEAD_QUALIFICATION_AGENT = '699bb4fccdfd71b8f1835e45'
const PERSONALIZATION_AGENT = '699bb4fc071399e40ad35222'
const OUTREACH_SEQUENCER_AGENT = '699bb4fcf7b483321150487d'
const REPLY_ROUTER_AGENT = '699bb4fca672b9b9376d7f1f'

// ─── Types ───
interface RawLead {
  id: string
  name: string
  company: string
  title: string
  industry: string
  company_size: string
  revenue: string
  linkedin_url: string
}

interface ScoredLead extends RawLead {
  authority_score: number
  revenue_stage_score: number
  pain_signals_score: number
  budget_score: number
  offer_alignment_score: number
  total_score: number
  classification: string
  reasoning: string
}

interface EmailStep {
  step: number
  day: number
  subject_line: string
  body: string
  purpose: string
}

interface PersonalizedSequence {
  lead_name: string
  lead_company: string
  personalized_hook: string
  emails: EmailStep[]
}

interface CampaignStrategy {
  daily_send_limit: number
  warmup_period_days: number
  sending_window: string
  timezone_strategy: string
}

interface SequenceOptStep {
  step: number
  optimal_send_day: string
  optimal_send_time: string
  subject_line_variants: string[]
  predicted_open_rate: string
  predicted_reply_rate: string
}

interface ReplyRules {
  positive_indicators: string[]
  negative_indicators: string[]
  stop_triggers: string[]
}

interface ProjectedResults {
  total_leads: number
  expected_opens: number
  expected_replies: number
  expected_meetings: number
  campaign_duration_days: number
}

interface ReplyEntry {
  id: string
  leadName: string
  replyText: string
  sentiment: string
  confidence: string
  keySignals: string[]
  intentSummary: string
  action: string
  actionReason: string
  responseSubject: string
  responseBody: string
  includesBooking: boolean
  followUpDate: string
  priority: string
  timestamp: string
}

type TabType = 'dashboard' | 'leads' | 'personalization' | 'campaign' | 'replies'

// ─── Helpers ───
function genId() {
  return Math.random().toString(36).substring(2, 11)
}

function parseCSV(text: string): Record<string, string>[] {
  const lines = text.trim().split('\n')
  if (lines.length < 2) return []
  const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/\s+/g, '_'))
  return lines.slice(1).filter(l => l.trim()).map(line => {
    const values: string[] = []
    let current = ''
    let inQuotes = false
    for (const ch of line) {
      if (ch === '"') { inQuotes = !inQuotes; continue }
      if (ch === ',' && !inQuotes) { values.push(current.trim()); current = ''; continue }
      current += ch
    }
    values.push(current.trim())
    const obj: Record<string, string> = {}
    headers.forEach((h, i) => { obj[h] = values[i] || '' })
    return obj
  })
}

function safeParseJSON(data: unknown): Record<string, unknown> {
  if (typeof data === 'string') {
    try { return JSON.parse(data) } catch { return {} }
  }
  if (data && typeof data === 'object') return data as Record<string, unknown>
  return {}
}

function classificationColor(c: string) {
  const cl = c.toLowerCase()
  if (cl.includes('qualified') || cl.includes('qualif')) return 'text-emerald-400 bg-emerald-400/10 border-emerald-400/30'
  if (cl.includes('review')) return 'text-amber-400 bg-amber-400/10 border-amber-400/30'
  return 'text-rose-400 bg-rose-400/10 border-rose-400/30'
}

function sentimentColor(s: string) {
  const sl = s.toLowerCase()
  if (sl.includes('positive')) return 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
  if (sl.includes('neutral')) return 'bg-amber-500/20 text-amber-400 border-amber-500/40'
  if (sl.includes('negative')) return 'bg-rose-500/20 text-rose-400 border-rose-500/40'
  if (sl.includes('out') || sl.includes('ooo')) return 'bg-gray-500/20 text-gray-400 border-gray-500/40'
  if (sl.includes('referral')) return 'bg-blue-500/20 text-blue-400 border-blue-500/40'
  return 'bg-gray-500/20 text-gray-400 border-gray-500/40'
}

function scoreBarColor(score: number, max: number) {
  const pct = score / max
  if (pct >= 0.7) return 'bg-emerald-500'
  if (pct >= 0.5) return 'bg-amber-500'
  return 'bg-rose-500'
}

// ─── Main Page Component ───
export default function Page() {
  const [activeTab, setActiveTab] = useState<TabType>('dashboard')

  // Lead state
  const [rawLeads, setRawLeads] = useState<RawLead[]>([])
  const [scoredLeads, setScoredLeads] = useState<ScoredLead[]>([])
  const [qualSummary, setQualSummary] = useState<{ total_leads: number; qualified_count: number; review_count: number; discard_count: number; average_score: number } | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [expandedLeadId, setExpandedLeadId] = useState<string | null>(null)
  const [leadPage, setLeadPage] = useState(1)
  const leadsPerPage = 10

  // Manual lead form
  const [manualForm, setManualForm] = useState<Omit<RawLead, 'id'>>({ name: '', company: '', title: '', industry: '', company_size: '', revenue: '', linkedin_url: '' })

  // Personalization state
  const [sequences, setSequences] = useState<PersonalizedSequence[]>([])
  const [totalSeqs, setTotalSeqs] = useState(0)
  const [totalEmails, setTotalEmails] = useState(0)
  const [expandedSeqIdx, setExpandedSeqIdx] = useState<number | null>(null)

  // Campaign state
  const [campaignStrategy, setCampaignStrategy] = useState<CampaignStrategy | null>(null)
  const [seqOptimization, setSeqOptimization] = useState<SequenceOptStep[]>([])
  const [replyRules, setReplyRules] = useState<ReplyRules | null>(null)
  const [projResults, setProjResults] = useState<ProjectedResults | null>(null)
  const [campaignActive, setCampaignActive] = useState(false)

  // Reply state
  const [replyText, setReplyText] = useState('')
  const [replyLeadContext, setReplyLeadContext] = useState('')
  const [replyHistory, setReplyHistory] = useState<ReplyEntry[]>([])
  const [currentReply, setCurrentReply] = useState<ReplyEntry | null>(null)
  const [copiedReply, setCopiedReply] = useState(false)

  // Metrics
  const [metrics, setMetrics] = useState({ totalLeads: 0, qualifiedLeads: 0, activeCampaigns: 0, callsBooked: 0, replyRate: 0, avgScore: 0 })

  // Activity log
  const [activityLog, setActivityLog] = useState<{ id: string; text: string; time: string; type: string }[]>([])

  // Loading / error / status
  const [loading, setLoading] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string | null>>({})
  const [statusMsg, setStatusMsg] = useState<Record<string, string | null>>({})

  const fileInputRef = useRef<HTMLInputElement>(null)

  // Hydration safety: avoid server/client mismatch for date rendering
  const [isClient, setIsClient] = useState(false)
  useEffect(() => { setIsClient(true) }, [])

  const addActivity = useCallback((text: string, type: string) => {
    setActivityLog(prev => [{ id: genId(), text, time: new Date().toLocaleTimeString(), type }, ...prev].slice(0, 50))
  }, [])

  // ─── CSV Upload ───
  const handleFileUpload = useCallback(async (file: File) => {
    setErrors(p => ({ ...p, upload: null }))
    setStatusMsg(p => ({ ...p, upload: 'Reading CSV file...' }))
    try {
      const text = await file.text()
      const parsed = parseCSV(text)
      if (parsed.length === 0) {
        setErrors(p => ({ ...p, upload: 'No valid data found in CSV. Ensure it has headers and data rows.' }))
        setStatusMsg(p => ({ ...p, upload: null }))
        return
      }
      const leads: RawLead[] = parsed.map(row => ({
        id: genId(),
        name: row.name || row.first_name ? `${row.first_name || ''} ${row.last_name || ''}`.trim() : row.name || 'Unknown',
        company: row.company || row.company_name || row.organization || '',
        title: row.title || row.job_title || row.position || '',
        industry: row.industry || row.sector || '',
        company_size: row.company_size || row.employees || row.size || '',
        revenue: row.revenue || row.annual_revenue || '',
        linkedin_url: row.linkedin_url || row.linkedin || row.profile_url || '',
      }))
      setRawLeads(prev => [...prev, ...leads])
      setMetrics(m => ({ ...m, totalLeads: m.totalLeads + leads.length }))
      setStatusMsg(p => ({ ...p, upload: `Successfully imported ${leads.length} leads from ${file.name}` }))
      addActivity(`Uploaded ${leads.length} leads from ${file.name}`, 'upload')
    } catch {
      setErrors(p => ({ ...p, upload: 'Failed to parse CSV file.' }))
    }
  }, [addActivity])

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    const file = e.dataTransfer.files[0]
    if (file && (file.name.endsWith('.csv') || file.type === 'text/csv')) handleFileUpload(file)
    else setErrors(p => ({ ...p, upload: 'Please upload a CSV file.' }))
  }, [handleFileUpload])

  const onFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) handleFileUpload(file)
    e.target.value = ''
  }, [handleFileUpload])

  // ─── Add Manual Lead ───
  const addManualLead = useCallback(() => {
    if (!manualForm.name.trim() || !manualForm.company.trim()) {
      setErrors(p => ({ ...p, manual: 'Name and Company are required.' }))
      return
    }
    setErrors(p => ({ ...p, manual: null }))
    const lead: RawLead = { ...manualForm, id: genId() }
    setRawLeads(prev => [...prev, lead])
    setMetrics(m => ({ ...m, totalLeads: m.totalLeads + 1 }))
    setManualForm({ name: '', company: '', title: '', industry: '', company_size: '', revenue: '', linkedin_url: '' })
    addActivity(`Added lead: ${lead.name} at ${lead.company}`, 'add')
  }, [manualForm, addActivity])

  // ─── Score Leads ───
  const scoreLeads = useCallback(async () => {
    const leadsToScore = rawLeads.filter(l => !scoredLeads.find(s => s.id === l.id))
    if (leadsToScore.length === 0 && rawLeads.length > 0) {
      // Re-score all
    }
    const allLeads = rawLeads.length > 0 ? rawLeads : []
    if (allLeads.length === 0) { setErrors(p => ({ ...p, score: 'No leads to score. Upload or add leads first.' })); return }

    setLoading(p => ({ ...p, score: true }))
    setErrors(p => ({ ...p, score: null }))
    setStatusMsg(p => ({ ...p, score: 'Analyzing leads against ICP criteria...' }))

    const leadDataMsg = JSON.stringify(allLeads.map(l => ({
      name: l.name, company: l.company, title: l.title, industry: l.industry,
      company_size: l.company_size, revenue: l.revenue, linkedin_url: l.linkedin_url
    })))

    try {
      const result = await callAIAgent(
        `Analyze and score the following leads against ICP criteria for a B2B coaching/consulting offer ($3K-$20K programs). Return the scoring for each lead.\n\nLeads data:\n${leadDataMsg}`,
        LEAD_QUALIFICATION_AGENT
      )

      if (result.success) {
        let data = safeParseJSON(result.response.result)
        const leads = Array.isArray(data.leads) ? data.leads : []
        const summary = data.summary && typeof data.summary === 'object' ? data.summary as Record<string, number> : null

        const scored: ScoredLead[] = allLeads.map((raw, idx) => {
          const match = leads[idx] || {}
          return {
            ...raw,
            authority_score: Number(match.authority_score) || 0,
            revenue_stage_score: Number(match.revenue_stage_score) || 0,
            pain_signals_score: Number(match.pain_signals_score) || 0,
            budget_score: Number(match.budget_score) || 0,
            offer_alignment_score: Number(match.offer_alignment_score) || 0,
            total_score: Number(match.total_score) || 0,
            classification: String(match.classification || 'Discard'),
            reasoning: String(match.reasoning || 'No analysis available'),
          }
        })

        setScoredLeads(scored)
        const summ = summary ? {
          total_leads: Number(summary.total_leads) || scored.length,
          qualified_count: Number(summary.qualified_count) || scored.filter(s => s.classification.toLowerCase().includes('qualified')).length,
          review_count: Number(summary.review_count) || scored.filter(s => s.classification.toLowerCase().includes('review')).length,
          discard_count: Number(summary.discard_count) || scored.filter(s => s.classification.toLowerCase().includes('discard')).length,
          average_score: Number(summary.average_score) || (scored.reduce((a, b) => a + b.total_score, 0) / scored.length)
        } : {
          total_leads: scored.length,
          qualified_count: scored.filter(s => s.total_score >= 7).length,
          review_count: scored.filter(s => s.total_score >= 5 && s.total_score < 7).length,
          discard_count: scored.filter(s => s.total_score < 5).length,
          average_score: scored.reduce((a, b) => a + b.total_score, 0) / scored.length
        }
        setQualSummary(summ)
        setMetrics(m => ({ ...m, totalLeads: scored.length, qualifiedLeads: summ.qualified_count, avgScore: Math.round(summ.average_score * 10) / 10 }))
        setStatusMsg(p => ({ ...p, score: `Scored ${scored.length} leads. ${summ.qualified_count} qualified, ${summ.review_count} need review, ${summ.discard_count} discarded.` }))
        addActivity(`Scored ${scored.length} leads - ${summ.qualified_count} qualified`, 'score')
      } else {
        setErrors(p => ({ ...p, score: result.error || 'Failed to score leads.' }))
      }
    } catch (err) {
      setErrors(p => ({ ...p, score: 'Network error scoring leads.' }))
    }
    setLoading(p => ({ ...p, score: false }))
    setStatusMsg(p => ({ ...p, score: null }))
  }, [rawLeads, scoredLeads, addActivity])

  // ─── Generate Personalization ───
  const generatePersonalization = useCallback(async () => {
    const selected = scoredLeads.filter(l => selectedIds.has(l.id))
    if (selected.length === 0) { setErrors(p => ({ ...p, personalize: 'Select qualified leads first.' })); return }

    setLoading(p => ({ ...p, personalize: true }))
    setErrors(p => ({ ...p, personalize: null }))
    setStatusMsg(p => ({ ...p, personalize: 'Crafting personalized sequences...' }))

    const msg = JSON.stringify(selected.map(l => ({
      name: l.name, company: l.company, title: l.title, industry: l.industry,
      company_size: l.company_size, revenue: l.revenue,
      total_score: l.total_score, classification: l.classification, reasoning: l.reasoning
    })))

    try {
      const result = await callAIAgent(
        `Generate personalized 4-step email outreach sequences for these qualified B2B leads. Each lead sells or could benefit from coaching/consulting programs ($3K-$20K).\n\nQualified leads:\n${msg}`,
        PERSONALIZATION_AGENT
      )

      if (result.success) {
        let data = safeParseJSON(result.response.result)
        const seqs = Array.isArray(data.personalized_sequences) ? (data.personalized_sequences as PersonalizedSequence[]) : []
        setSequences(seqs)
        setTotalSeqs(Number(data.total_sequences) || seqs.length)
        setTotalEmails(Number(data.total_emails) || seqs.reduce((a, s) => a + (Array.isArray(s.emails) ? s.emails.length : 0), 0))
        setStatusMsg(p => ({ ...p, personalize: `Generated ${seqs.length} personalized sequences with ${seqs.reduce((a, s) => a + (Array.isArray(s.emails) ? s.emails.length : 0), 0)} emails.` }))
        addActivity(`Generated ${seqs.length} personalized email sequences`, 'personalize')
        setActiveTab('personalization')
      } else {
        setErrors(p => ({ ...p, personalize: result.error || 'Failed to generate sequences.' }))
      }
    } catch {
      setErrors(p => ({ ...p, personalize: 'Network error generating sequences.' }))
    }
    setLoading(p => ({ ...p, personalize: false }))
  }, [scoredLeads, selectedIds, addActivity])

  // ─── Optimize Campaign ───
  const optimizeCampaign = useCallback(async () => {
    if (sequences.length === 0) { setErrors(p => ({ ...p, campaign: 'No sequences to optimize.' })); return }

    setLoading(p => ({ ...p, campaign: true }))
    setErrors(p => ({ ...p, campaign: null }))
    setStatusMsg(p => ({ ...p, campaign: 'Optimizing campaign timing and strategy...' }))

    try {
      const result = await callAIAgent(
        `Optimize this outreach campaign timing, A/B tests, and engagement predictions. Generate campaign strategy, sequence optimization, reply rules, and projected results.\n\nSequences:\n${JSON.stringify(sequences)}`,
        OUTREACH_SEQUENCER_AGENT
      )

      if (result.success) {
        let data = safeParseJSON(result.response.result)
        const cs = data.campaign_strategy as CampaignStrategy | undefined
        if (cs) setCampaignStrategy({ daily_send_limit: Number(cs.daily_send_limit) || 0, warmup_period_days: Number(cs.warmup_period_days) || 0, sending_window: String(cs.sending_window || ''), timezone_strategy: String(cs.timezone_strategy || '') })
        const so = Array.isArray(data.sequence_optimization) ? (data.sequence_optimization as SequenceOptStep[]) : []
        setSeqOptimization(so)
        const rr = data.reply_rules as ReplyRules | undefined
        if (rr) setReplyRules({ positive_indicators: Array.isArray(rr.positive_indicators) ? rr.positive_indicators : [], negative_indicators: Array.isArray(rr.negative_indicators) ? rr.negative_indicators : [], stop_triggers: Array.isArray(rr.stop_triggers) ? rr.stop_triggers : [] })
        const pr = data.projected_results as ProjectedResults | undefined
        if (pr) setProjResults({ total_leads: Number(pr.total_leads) || 0, expected_opens: Number(pr.expected_opens) || 0, expected_replies: Number(pr.expected_replies) || 0, expected_meetings: Number(pr.expected_meetings) || 0, campaign_duration_days: Number(pr.campaign_duration_days) || 0 })
        setStatusMsg(p => ({ ...p, campaign: 'Campaign strategy optimized.' }))
        addActivity('Campaign strategy optimized', 'campaign')
      } else {
        setErrors(p => ({ ...p, campaign: result.error || 'Failed to optimize campaign.' }))
      }
    } catch {
      setErrors(p => ({ ...p, campaign: 'Network error optimizing campaign.' }))
    }
    setLoading(p => ({ ...p, campaign: false }))
  }, [sequences, addActivity])

  const launchCampaign = useCallback(() => {
    setCampaignActive(true)
    setMetrics(m => ({ ...m, activeCampaigns: m.activeCampaigns + 1 }))
    addActivity('Campaign launched', 'launch')
  }, [addActivity])

  // ─── Analyze Reply ───
  const analyzeReply = useCallback(async () => {
    if (!replyText.trim()) { setErrors(p => ({ ...p, reply: 'Paste a reply to analyze.' })); return }

    setLoading(p => ({ ...p, reply: true }))
    setErrors(p => ({ ...p, reply: null }))
    setStatusMsg(p => ({ ...p, reply: 'Analyzing reply sentiment...' }))

    try {
      const result = await callAIAgent(
        `Analyze this incoming email reply from a B2B outreach campaign. Classify sentiment, recommend sequence action, and generate an appropriate response.\n\nLead context: ${replyLeadContext || 'Not specified'}\n\nReply:\n${replyText}`,
        REPLY_ROUTER_AGENT
      )

      if (result.success) {
        let data = safeParseJSON(result.response.result)
        const ra = (data.reply_analysis || {}) as Record<string, unknown>
        const sa = (data.sequence_action || {}) as Record<string, string>
        const gr = (data.generated_response || {}) as Record<string, unknown>

        const entry: ReplyEntry = {
          id: genId(),
          leadName: replyLeadContext || 'Unknown',
          replyText,
          sentiment: String(ra.sentiment || 'Unknown'),
          confidence: String(ra.confidence || 'N/A'),
          keySignals: Array.isArray(ra.key_signals) ? ra.key_signals as string[] : [],
          intentSummary: String(ra.intent_summary || ''),
          action: String(sa.action || ''),
          actionReason: String(sa.reason || ''),
          responseSubject: String(gr.subject_line || ''),
          responseBody: String(gr.body || ''),
          includesBooking: Boolean(gr.includes_booking_link),
          followUpDate: String(gr.follow_up_date || ''),
          priority: String(gr.priority || 'Normal'),
          timestamp: new Date().toLocaleString()
        }
        setCurrentReply(entry)
        setReplyHistory(prev => [entry, ...prev])
        if (entry.sentiment.toLowerCase().includes('positive')) {
          setMetrics(m => ({ ...m, callsBooked: m.callsBooked + 1 }))
        }
        const totalReplies = replyHistory.length + 1
        setMetrics(m => ({ ...m, replyRate: Math.round((totalReplies / Math.max(m.totalLeads, 1)) * 100) }))
        setStatusMsg(p => ({ ...p, reply: `Reply classified as ${entry.sentiment}` }))
        addActivity(`Reply analyzed: ${entry.sentiment} from ${entry.leadName}`, 'reply')
      } else {
        setErrors(p => ({ ...p, reply: result.error || 'Failed to analyze reply.' }))
      }
    } catch {
      setErrors(p => ({ ...p, reply: 'Network error analyzing reply.' }))
    }
    setLoading(p => ({ ...p, reply: false }))
  }, [replyText, replyLeadContext, replyHistory, addActivity])

  const copyResponse = useCallback(() => {
    if (currentReply) {
      navigator.clipboard.writeText(`Subject: ${currentReply.responseSubject}\n\n${currentReply.responseBody}`)
      setCopiedReply(true)
      setTimeout(() => setCopiedReply(false), 2000)
    }
  }, [currentReply])

  // ─── Pagination ───
  const displayLeads = scoredLeads.length > 0 ? scoredLeads : rawLeads
  const totalPages = Math.ceil(displayLeads.length / leadsPerPage)
  const paginatedLeads = displayLeads.slice((leadPage - 1) * leadsPerPage, leadPage * leadsPerPage)

  const tabs: { key: TabType; label: string; icon: React.ReactNode }[] = [
    { key: 'dashboard', label: 'Dashboard', icon: <FiHome /> },
    { key: 'leads', label: 'Lead Input', icon: <FiUpload /> },
    { key: 'personalization', label: 'Personalization', icon: <FiMail /> },
    { key: 'campaign', label: 'Campaign', icon: <FiSend /> },
    { key: 'replies', label: 'Replies', icon: <FiMessageSquare /> },
  ]

  // ─── Inline alert component ───
  const InlineAlert = ({ type, message }: { type: 'error' | 'success' | 'info'; message: string }) => {
    const colors = type === 'error' ? 'bg-rose-500/10 border-rose-500/30 text-rose-400' : type === 'success' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400' : 'bg-blue-500/10 border-blue-500/30 text-blue-400'
    const Icon = type === 'error' ? FiAlertCircle : type === 'success' ? FiCheckCircle : FiActivity
    return (
      <div className={`flex items-center gap-2 px-4 py-3 rounded-lg border ${colors} font-['Rubik',sans-serif] text-sm`}>
        <Icon className="shrink-0" /> <span>{message}</span>
      </div>
    )
  }

  // ─── Brass Button ───
  const BrassButton = ({ children, onClick, disabled, className = '', size = 'md' }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; className?: string; size?: 'sm' | 'md' | 'lg' }) => {
    const sz = size === 'sm' ? 'px-3 py-1.5 text-xs' : size === 'lg' ? 'px-6 py-3 text-base' : 'px-4 py-2 text-sm'
    return (
      <button onClick={onClick} disabled={disabled}
        className={`${sz} font-['Rubik',sans-serif] font-medium rounded-lg text-white transition-all duration-300
          ${disabled ? 'opacity-50 cursor-not-allowed bg-gray-600' : 'bg-gradient-to-r from-[#C9973B] to-[#D4A853] hover:shadow-[0_0_20px_rgba(212,168,83,0.4)] hover:brightness-110 active:scale-[0.98]'}
          ${className}`}>
        {children}
      </button>
    )
  }

  // ─── MetricCard ───
  const MetricCard = ({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string | number; sub?: string }) => (
    <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-5 hover:border-[#D4A853]/40 hover:shadow-[0_0_15px_rgba(212,168,83,0.15)] transition-all duration-300">
      <div className="flex items-center gap-3 mb-3">
        <div className="w-10 h-10 rounded-lg bg-[#D4A853]/10 flex items-center justify-center text-[#D4A853]">{icon}</div>
        <span className="text-gray-400 text-sm font-['Rubik',sans-serif]">{label}</span>
      </div>
      <div className="text-2xl font-bold text-white font-['Lora',serif]">{value}</div>
      {sub && <div className="text-xs text-gray-500 mt-1 font-['Rubik',sans-serif]">{sub}</div>}
    </div>
  )

  return (
    <div className="min-h-screen bg-[#0F172A] font-['Rubik',sans-serif]">
      {/* ─── Top Nav ─── */}
      <header className="bg-[#1E293B] border-b border-[#D4A853]/20 sticky top-0 z-50">
        <div className="max-w-[1440px] mx-auto flex items-center justify-between px-6 h-16">
          <div className="flex items-center gap-4">
            <img src="https://asset.lyzr.app/Co7kW7Kf" alt="Logo" className="h-8 w-8 rounded-lg object-cover" />
            <h1 className="text-lg font-bold text-white font-['Lora',serif] tracking-wide">Pipeline Predictability System</h1>
          </div>
          <nav className="flex items-center gap-1">
            {tabs.map(t => (
              <button key={t.key} onClick={() => setActiveTab(t.key)}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all duration-300
                  ${activeTab === t.key
                    ? 'text-[#D4A853] bg-[#D4A853]/10 border border-[#D4A853]/30'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'}`}>
                {t.icon} <span className="hidden md:inline">{t.label}</span>
              </button>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <button className="w-9 h-9 rounded-lg bg-[#0F172A] flex items-center justify-center text-gray-400 hover:text-[#D4A853] transition-colors">
              <FiBell size={16} />
            </button>
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#C9973B] to-[#D4A853] flex items-center justify-center text-xs font-bold text-white">OP</div>
          </div>
        </div>
      </header>

      <main className="max-w-[1440px] mx-auto px-6 py-6">

        {/* ═══════════ DASHBOARD ═══════════ */}
        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-2xl font-bold text-white font-['Lora',serif]">Pipeline Dashboard</h2>
              <span className="text-xs text-gray-500 font-['Rubik',sans-serif]">{isClient ? new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) : ''}</span>
            </div>

            {/* Metrics Grid */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
              <MetricCard icon={<FiUsers size={18} />} label="Total Leads" value={metrics.totalLeads} />
              <MetricCard icon={<FiTarget size={18} />} label="Qualified" value={metrics.qualifiedLeads} />
              <MetricCard icon={<FiSend size={18} />} label="Active Campaigns" value={metrics.activeCampaigns} />
              <MetricCard icon={<FiCalendar size={18} />} label="Calls Booked" value={metrics.callsBooked} />
              <MetricCard icon={<FiBarChart2 size={18} />} label="Reply Rate" value={`${metrics.replyRate}%`} />
              <MetricCard icon={<FiTrendingUp size={18} />} label="Avg Score" value={metrics.avgScore} sub="out of 10" />
            </div>

            {/* Pipeline Funnel */}
            <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-6">
              <h3 className="text-lg font-semibold text-white font-['Lora',serif] mb-4">Pipeline Funnel</h3>
              <div className="flex flex-col gap-3">
                {[
                  { label: 'Leads Uploaded', value: metrics.totalLeads, pct: 100 },
                  { label: 'Qualified', value: metrics.qualifiedLeads, pct: metrics.totalLeads > 0 ? Math.round((metrics.qualifiedLeads / metrics.totalLeads) * 100) : 0 },
                  { label: 'Sequences Generated', value: totalSeqs, pct: metrics.qualifiedLeads > 0 ? Math.round((totalSeqs / metrics.qualifiedLeads) * 100) : 0 },
                  { label: 'Campaigns Active', value: metrics.activeCampaigns, pct: totalSeqs > 0 ? Math.round((metrics.activeCampaigns / totalSeqs) * 100) : 0 },
                  { label: 'Calls Booked', value: metrics.callsBooked, pct: metrics.activeCampaigns > 0 ? Math.min(100, Math.round((metrics.callsBooked / metrics.activeCampaigns) * 100)) : 0 },
                ].map((stage, i) => (
                  <div key={i} className="flex items-center gap-4">
                    <span className="w-40 text-sm text-gray-400 text-right">{stage.label}</span>
                    <div className="flex-1 h-8 bg-[#0F172A] rounded-lg overflow-hidden relative">
                      <div className="h-full rounded-lg bg-gradient-to-r from-[#C9973B] to-[#D4A853] transition-all duration-500"
                        style={{ width: `${Math.max(stage.pct, stage.value > 0 ? 3 : 0)}%` }} />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-white font-medium">{stage.value}</span>
                    </div>
                    <span className="w-12 text-xs text-gray-500 text-right">{stage.pct}%</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Activity & Campaign Status */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-6">
                <h3 className="text-lg font-semibold text-white font-['Lora',serif] mb-4">Recent Activity</h3>
                {activityLog.length === 0 ? (
                  <p className="text-gray-500 text-sm">No activity yet. Start by uploading leads.</p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-2">
                    {activityLog.map(a => (
                      <div key={a.id} className="flex items-start gap-3 py-2 border-b border-gray-700/50 last:border-0">
                        <div className="w-2 h-2 rounded-full bg-[#D4A853] mt-1.5 shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-gray-300 truncate">{a.text}</p>
                          <p className="text-xs text-gray-500">{a.time}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-6">
                <h3 className="text-lg font-semibold text-white font-['Lora',serif] mb-4">Campaign Status</h3>
                {campaignActive ? (
                  <div className="space-y-4">
                    <div className="flex items-center gap-3">
                      <div className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse" />
                      <span className="text-emerald-400 font-medium">Campaign Active</span>
                    </div>
                    {projResults && (
                      <div className="grid grid-cols-2 gap-3">
                        <div className="bg-[#0F172A] rounded-lg p-3">
                          <p className="text-xs text-gray-500">Expected Opens</p>
                          <p className="text-lg font-bold text-white">{projResults.expected_opens}</p>
                        </div>
                        <div className="bg-[#0F172A] rounded-lg p-3">
                          <p className="text-xs text-gray-500">Expected Replies</p>
                          <p className="text-lg font-bold text-white">{projResults.expected_replies}</p>
                        </div>
                        <div className="bg-[#0F172A] rounded-lg p-3">
                          <p className="text-xs text-gray-500">Expected Meetings</p>
                          <p className="text-lg font-bold text-white">{projResults.expected_meetings}</p>
                        </div>
                        <div className="bg-[#0F172A] rounded-lg p-3">
                          <p className="text-xs text-gray-500">Duration</p>
                          <p className="text-lg font-bold text-white">{projResults.campaign_duration_days} days</p>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-gray-500 text-sm">No active campaigns. Complete the pipeline to launch.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ═══════════ LEAD INPUT ═══════════ */}
        {activeTab === 'leads' && (
          <div className="space-y-6">
            <h2 className="text-2xl font-bold text-white font-['Lora',serif]">Lead Input & Qualification</h2>

            {/* Upload + Manual Entry */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* CSV Upload */}
              <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-6">
                <h3 className="text-lg font-semibold text-white font-['Lora',serif] mb-4 flex items-center gap-2"><FiUpload className="text-[#D4A853]" /> CSV Upload</h3>
                <div onDrop={onDrop} onDragOver={e => e.preventDefault()}
                  className="border-2 border-dashed border-[#D4A853]/30 rounded-xl p-8 text-center cursor-pointer hover:border-[#D4A853]/60 hover:bg-[#D4A853]/5 transition-all duration-300"
                  onClick={() => fileInputRef.current?.click()}>
                  <FiUpload className="mx-auto mb-3 text-[#D4A853]" size={32} />
                  <p className="text-gray-300 font-medium mb-1">Drag & drop your CSV here</p>
                  <p className="text-gray-500 text-sm">or click to browse files</p>
                  <input ref={fileInputRef} type="file" accept=".csv" className="hidden" onChange={onFileSelect} />
                </div>
                {errors.upload && <div className="mt-3"><InlineAlert type="error" message={errors.upload} /></div>}
                {statusMsg.upload && <div className="mt-3"><InlineAlert type="success" message={statusMsg.upload} /></div>}
              </div>

              {/* Manual Entry */}
              <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-6">
                <h3 className="text-lg font-semibold text-white font-['Lora',serif] mb-4 flex items-center gap-2"><FiPlus className="text-[#D4A853]" /> Manual Entry</h3>
                <div className="grid grid-cols-2 gap-3">
                  {(['name', 'company', 'title', 'industry', 'company_size', 'revenue', 'linkedin_url'] as const).map(field => (
                    <div key={field} className={field === 'linkedin_url' ? 'col-span-2' : ''}>
                      <label className="text-xs text-gray-400 mb-1 block capitalize">{field.replace(/_/g, ' ')}</label>
                      <input value={manualForm[field]} onChange={e => setManualForm(p => ({ ...p, [field]: e.target.value }))}
                        className="w-full bg-[#0F172A] border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-[#D4A853] focus:ring-1 focus:ring-[#D4A853]/30 focus:outline-none transition-all"
                        placeholder={field.replace(/_/g, ' ')} />
                    </div>
                  ))}
                </div>
                <div className="mt-4 flex gap-3">
                  <BrassButton onClick={addManualLead} size="sm"><span className="flex items-center gap-1.5"><FiPlus size={14} /> Add Lead</span></BrassButton>
                </div>
                {errors.manual && <div className="mt-3"><InlineAlert type="error" message={errors.manual} /></div>}
              </div>
            </div>

            {/* Summary Stats */}
            {qualSummary && (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                <MetricCard icon={<FiUsers size={16} />} label="Total" value={qualSummary.total_leads} />
                <MetricCard icon={<FiCheckCircle size={16} />} label="Qualified" value={qualSummary.qualified_count} />
                <MetricCard icon={<FiAlertCircle size={16} />} label="Review" value={qualSummary.review_count} />
                <MetricCard icon={<FiXCircle size={16} />} label="Discard" value={qualSummary.discard_count} />
                <MetricCard icon={<FiTrendingUp size={16} />} label="Avg Score" value={Math.round(qualSummary.average_score * 10) / 10} sub="out of 10" />
              </div>
            )}

            {/* Leads Table */}
            <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl overflow-hidden">
              <div className="flex items-center justify-between px-6 py-4 border-b border-gray-700/50">
                <h3 className="text-lg font-semibold text-white font-['Lora',serif]">
                  Leads <span className="text-sm text-gray-400 font-['Rubik',sans-serif] ml-2">({displayLeads.length} total)</span>
                </h3>
                <div className="flex gap-3">
                  <BrassButton onClick={scoreLeads} disabled={loading.score || rawLeads.length === 0} size="sm">
                    {loading.score ? <span className="flex items-center gap-2"><Spinner className="w-4 h-4" /> Scoring...</span> : <span className="flex items-center gap-1.5"><FiZap size={14} /> Score & Enrich Leads</span>}
                  </BrassButton>
                  {scoredLeads.length > 0 && selectedIds.size > 0 && (
                    <BrassButton onClick={generatePersonalization} disabled={loading.personalize} size="sm">
                      {loading.personalize ? <span className="flex items-center gap-2"><Spinner className="w-4 h-4" /> Generating...</span> : <span className="flex items-center gap-1.5"><FiMail size={14} /> Send to Personalization ({selectedIds.size})</span>}
                    </BrassButton>
                  )}
                </div>
              </div>

              {loading.score && <div className="px-6 py-3"><InlineAlert type="info" message="Analyzing leads against ICP criteria..." /></div>}
              {errors.score && <div className="px-6 py-3"><InlineAlert type="error" message={errors.score} /></div>}

              {displayLeads.length === 0 ? (
                <div className="px-6 py-12 text-center text-gray-500">
                  <FiUsers className="mx-auto mb-3" size={40} />
                  <p>No leads yet. Upload a CSV or add leads manually.</p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr className="bg-[#0F172A]">
                          {scoredLeads.length > 0 && <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium w-10"><input type="checkbox" className="rounded accent-[#D4A853]"
                            checked={paginatedLeads.every(l => selectedIds.has(l.id))}
                            onChange={e => {
                              const newSet = new Set(selectedIds)
                              paginatedLeads.forEach(l => { if (e.target.checked) newSet.add(l.id); else newSet.delete(l.id) })
                              setSelectedIds(newSet)
                            }} /></th>}
                          <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Name</th>
                          <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Company</th>
                          <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Title</th>
                          <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Industry</th>
                          {scoredLeads.length > 0 && (
                            <>
                              <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Score</th>
                              <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Status</th>
                              <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium w-10"></th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedLeads.map((lead, idx) => {
                          const scored = scoredLeads.find(s => s.id === lead.id)
                          const isExpanded = expandedLeadId === lead.id
                          return (
                            <React.Fragment key={lead.id}>
                              <tr className={`border-b border-gray-700/30 hover:bg-[#D4A853]/5 transition-colors ${idx % 2 === 0 ? 'bg-[#1E293B]' : 'bg-[#1a2436]'}`}>
                                {scoredLeads.length > 0 && <td className="px-4 py-3"><input type="checkbox" className="rounded accent-[#D4A853]" checked={selectedIds.has(lead.id)} onChange={e => {
                                  const s = new Set(selectedIds); if (e.target.checked) s.add(lead.id); else s.delete(lead.id); setSelectedIds(s)
                                }} /></td>}
                                <td className="px-4 py-3 text-sm text-white font-medium">{lead.name}</td>
                                <td className="px-4 py-3 text-sm text-gray-300">{lead.company}</td>
                                <td className="px-4 py-3 text-sm text-gray-300">{lead.title}</td>
                                <td className="px-4 py-3 text-sm text-gray-400">{lead.industry}</td>
                                {scored && (
                                  <>
                                    <td className="px-4 py-3">
                                      <span className={`text-sm font-bold ${scored.total_score >= 7 ? 'text-emerald-400' : scored.total_score >= 5 ? 'text-amber-400' : 'text-rose-400'}`}>{scored.total_score}/10</span>
                                    </td>
                                    <td className="px-4 py-3">
                                      <span className={`text-xs px-2 py-1 rounded-full border ${classificationColor(scored.classification)}`}>{scored.classification}</span>
                                    </td>
                                    <td className="px-4 py-3">
                                      <button onClick={() => setExpandedLeadId(isExpanded ? null : lead.id)} className="text-gray-400 hover:text-[#D4A853] transition-colors">
                                        {isExpanded ? <FiChevronDown size={16} /> : <FiChevronRight size={16} />}
                                      </button>
                                    </td>
                                  </>
                                )}
                              </tr>
                              {scored && isExpanded && (
                                <tr className="bg-[#0F172A]">
                                  <td colSpan={8} className="px-6 py-4">
                                    <div className="grid grid-cols-5 gap-4 mb-3">
                                      {[
                                        { label: 'Authority', score: scored.authority_score, max: 2 },
                                        { label: 'Revenue Stage', score: scored.revenue_stage_score, max: 2 },
                                        { label: 'Pain Signals', score: scored.pain_signals_score, max: 2 },
                                        { label: 'Budget', score: scored.budget_score, max: 2 },
                                        { label: 'Offer Alignment', score: scored.offer_alignment_score, max: 2 },
                                      ].map(s => (
                                        <div key={s.label}>
                                          <div className="flex justify-between mb-1">
                                            <span className="text-xs text-gray-400">{s.label}</span>
                                            <span className="text-xs text-white font-medium">{s.score}/{s.max}</span>
                                          </div>
                                          <div className="h-2 bg-gray-700 rounded-full overflow-hidden">
                                            <div className={`h-full rounded-full ${scoreBarColor(s.score, s.max)} transition-all`} style={{ width: `${(s.score / s.max) * 100}%` }} />
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                    <p className="text-sm text-gray-400 italic">{scored.reasoning}</p>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Pagination */}
                  {totalPages > 1 && (
                    <div className="flex items-center justify-center gap-2 px-6 py-4 border-t border-gray-700/50">
                      <button onClick={() => setLeadPage(p => Math.max(1, p - 1))} disabled={leadPage === 1}
                        className="p-2 rounded-lg text-gray-400 hover:text-[#D4A853] disabled:opacity-30 transition-colors"><FiChevronLeft size={16} /></button>
                      {Array.from({ length: totalPages }, (_, i) => i + 1).slice(Math.max(0, leadPage - 3), leadPage + 2).map(p => (
                        <button key={p} onClick={() => setLeadPage(p)}
                          className={`w-8 h-8 rounded-lg text-sm font-medium transition-all ${p === leadPage ? 'bg-[#D4A853] text-white' : 'text-gray-400 hover:bg-white/5'}`}>{p}</button>
                      ))}
                      <button onClick={() => setLeadPage(p => Math.min(totalPages, p + 1))} disabled={leadPage === totalPages}
                        className="p-2 rounded-lg text-gray-400 hover:text-[#D4A853] disabled:opacity-30 transition-colors"><FiChevronRight size={16} /></button>
                    </div>
                  )}
                </>
              )}
            </div>

            {errors.personalize && <InlineAlert type="error" message={errors.personalize} />}
          </div>
        )}

        {/* ═══════════ PERSONALIZATION ═══════════ */}
        {activeTab === 'personalization' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-2xl font-bold text-white font-['Lora',serif]">Personalization Studio</h2>
              {sequences.length > 0 && (
                <div className="flex gap-4 text-sm">
                  <span className="text-gray-400">Sequences: <span className="text-[#D4A853] font-bold">{totalSeqs}</span></span>
                  <span className="text-gray-400">Total Emails: <span className="text-[#D4A853] font-bold">{totalEmails}</span></span>
                </div>
              )}
            </div>

            {sequences.length === 0 ? (
              <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-12 text-center">
                <FiMail className="mx-auto mb-4 text-gray-600" size={48} />
                <p className="text-gray-400 mb-2">No personalized sequences yet.</p>
                <p className="text-gray-500 text-sm mb-4">Go to Lead Input, score your leads, select qualified ones, and click &quot;Send to Personalization&quot;.</p>
                <BrassButton onClick={() => setActiveTab('leads')} size="sm"><span className="flex items-center gap-1.5"><FiArrowRight size={14} /> Go to Lead Input</span></BrassButton>
              </div>
            ) : (
              <>
                {sequences.map((seq, idx) => (
                  <div key={idx} className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl overflow-hidden hover:border-[#D4A853]/40 transition-all duration-300">
                    <button onClick={() => setExpandedSeqIdx(expandedSeqIdx === idx ? null : idx)}
                      className="w-full flex items-center justify-between px-6 py-4 text-left">
                      <div>
                        <h3 className="text-white font-semibold font-['Lora',serif]">{seq.lead_name}</h3>
                        <p className="text-gray-400 text-sm">{seq.lead_company}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-gray-500 bg-[#0F172A] px-3 py-1 rounded-full">{Array.isArray(seq.emails) ? seq.emails.length : 0} emails</span>
                        {expandedSeqIdx === idx ? <FiChevronDown className="text-[#D4A853]" /> : <FiChevronRight className="text-gray-400" />}
                      </div>
                    </button>

                    {expandedSeqIdx === idx && (
                      <div className="px-6 pb-6 space-y-4">
                        {/* Hook */}
                        <div className="bg-[#D4A853]/5 border-l-4 border-[#D4A853] rounded-r-lg px-4 py-3">
                          <p className="text-xs text-[#D4A853] font-medium mb-1">Personalized Hook</p>
                          <p className="text-sm text-gray-300 italic">{seq.personalized_hook}</p>
                        </div>

                        {/* Email Steps */}
                        <div className="space-y-3">
                          {Array.isArray(seq.emails) && seq.emails.map((email, eIdx) => (
                            <div key={eIdx} className="bg-[#0F172A] rounded-lg border border-gray-700/50 overflow-hidden">
                              <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-700/30">
                                <div className="w-8 h-8 rounded-full bg-[#D4A853]/10 flex items-center justify-center">
                                  <span className="text-xs font-bold text-[#D4A853]">{email.step}</span>
                                </div>
                                <div className="flex-1">
                                  <p className="text-sm text-white font-medium">Day {email.day}: {email.subject_line}</p>
                                </div>
                                <span className="text-xs bg-[#1E293B] text-gray-400 px-2 py-1 rounded">{email.purpose}</span>
                              </div>
                              <div className="px-4 py-3">
                                <p className="text-sm text-gray-300 whitespace-pre-line">{email.body}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}

                <div className="flex justify-end">
                  <BrassButton onClick={() => setActiveTab('campaign')} size="lg">
                    <span className="flex items-center gap-2"><FiArrowRight size={16} /> Proceed to Campaign</span>
                  </BrassButton>
                </div>
              </>
            )}
          </div>
        )}

        {/* ═══════════ CAMPAIGN ═══════════ */}
        {activeTab === 'campaign' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-2xl font-bold text-white font-['Lora',serif]">Campaign Launch & Optimization</h2>
              <div className="flex gap-3">
                {!campaignStrategy && sequences.length > 0 && (
                  <BrassButton onClick={optimizeCampaign} disabled={loading.campaign}>
                    {loading.campaign ? <span className="flex items-center gap-2"><Spinner className="w-4 h-4" /> Optimizing...</span> : <span className="flex items-center gap-1.5"><FiZap size={14} /> Optimize Campaign Strategy</span>}
                  </BrassButton>
                )}
                {campaignStrategy && !campaignActive && (
                  <BrassButton onClick={launchCampaign} size="lg">
                    <span className="flex items-center gap-2"><FiSend size={16} /> Launch Campaign</span>
                  </BrassButton>
                )}
              </div>
            </div>

            {loading.campaign && <InlineAlert type="info" message="Optimizing campaign timing and strategy..." />}
            {errors.campaign && <InlineAlert type="error" message={errors.campaign} />}
            {campaignActive && <InlineAlert type="success" message="Campaign is live and running." />}

            {!campaignStrategy && sequences.length === 0 && (
              <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-12 text-center">
                <FiSend className="mx-auto mb-4 text-gray-600" size={48} />
                <p className="text-gray-400 mb-2">No sequences to optimize yet.</p>
                <p className="text-gray-500 text-sm mb-4">Generate personalized sequences first.</p>
                <BrassButton onClick={() => setActiveTab('personalization')} size="sm"><span className="flex items-center gap-1.5"><FiArrowRight size={14} /> Go to Personalization</span></BrassButton>
              </div>
            )}

            {campaignStrategy && (
              <>
                {/* Strategy Tiles */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <MetricCard icon={<FiMail size={16} />} label="Daily Send Limit" value={campaignStrategy.daily_send_limit} />
                  <MetricCard icon={<FiCalendar size={16} />} label="Warmup Period" value={`${campaignStrategy.warmup_period_days} days`} />
                  <MetricCard icon={<FiClock size={16} />} label="Sending Window" value={campaignStrategy.sending_window} />
                  <MetricCard icon={<FiTarget size={16} />} label="Timezone" value={campaignStrategy.timezone_strategy} />
                </div>

                {/* Sequence Optimization Table */}
                <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-gray-700/50">
                    <h3 className="text-lg font-semibold text-white font-['Lora',serif]">Sequence Optimization</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr className="bg-[#0F172A]">
                          <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Step</th>
                          <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Send Day</th>
                          <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Send Time</th>
                          <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Subject Variants</th>
                          <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Open Rate</th>
                          <th className="px-4 py-3 text-left text-xs text-gray-400 font-medium">Reply Rate</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Array.isArray(seqOptimization) && seqOptimization.map((step, idx) => (
                          <tr key={idx} className={`border-b border-gray-700/30 hover:bg-[#D4A853]/5 transition-colors ${idx % 2 === 0 ? '' : 'bg-[#1a2436]'}`}>
                            <td className="px-4 py-3">
                              <span className="w-7 h-7 rounded-full bg-[#D4A853]/10 text-[#D4A853] text-xs font-bold inline-flex items-center justify-center">{step.step}</span>
                            </td>
                            <td className="px-4 py-3 text-sm text-white">{step.optimal_send_day}</td>
                            <td className="px-4 py-3 text-sm text-gray-300">{step.optimal_send_time}</td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1">
                                {Array.isArray(step.subject_line_variants) && step.subject_line_variants.map((v, vi) => (
                                  <span key={vi} className="text-xs bg-[#0F172A] text-gray-300 px-2 py-1 rounded border border-gray-700/50">{v}</span>
                                ))}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-sm text-emerald-400 font-medium">{step.predicted_open_rate}</td>
                            <td className="px-4 py-3 text-sm text-[#D4A853] font-medium">{step.predicted_reply_rate}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Reply Rules */}
                {replyRules && (
                  <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-6">
                    <h3 className="text-lg font-semibold text-white font-['Lora',serif] mb-4">Reply Detection Rules</h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                      <div>
                        <h4 className="text-sm font-medium text-emerald-400 mb-3 flex items-center gap-1.5"><FiCheckCircle size={14} /> Positive Indicators</h4>
                        <div className="flex flex-wrap gap-2">
                          {Array.isArray(replyRules.positive_indicators) && replyRules.positive_indicators.map((ind, i) => (
                            <span key={i} className="text-xs bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-2 py-1 rounded-full">{ind}</span>
                          ))}
                        </div>
                      </div>
                      <div>
                        <h4 className="text-sm font-medium text-rose-400 mb-3 flex items-center gap-1.5"><FiXCircle size={14} /> Negative Indicators</h4>
                        <div className="flex flex-wrap gap-2">
                          {Array.isArray(replyRules.negative_indicators) && replyRules.negative_indicators.map((ind, i) => (
                            <span key={i} className="text-xs bg-rose-500/10 text-rose-400 border border-rose-500/30 px-2 py-1 rounded-full">{ind}</span>
                          ))}
                        </div>
                      </div>
                      <div>
                        <h4 className="text-sm font-medium text-amber-400 mb-3 flex items-center gap-1.5"><FiAlertCircle size={14} /> Stop Triggers</h4>
                        <div className="flex flex-wrap gap-2">
                          {Array.isArray(replyRules.stop_triggers) && replyRules.stop_triggers.map((ind, i) => (
                            <span key={i} className="text-xs bg-amber-500/10 text-amber-400 border border-amber-500/30 px-2 py-1 rounded-full">{ind}</span>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Projected Results */}
                {projResults && (
                  <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-6">
                    <h3 className="text-lg font-semibold text-white font-['Lora',serif] mb-4">Projected Results</h3>
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                      {[
                        { label: 'Total Leads', value: projResults.total_leads, icon: <FiUsers size={16} /> },
                        { label: 'Expected Opens', value: projResults.expected_opens, icon: <FiMail size={16} /> },
                        { label: 'Expected Replies', value: projResults.expected_replies, icon: <FiMessageSquare size={16} /> },
                        { label: 'Expected Meetings', value: projResults.expected_meetings, icon: <FiCalendar size={16} /> },
                        { label: 'Campaign Duration', value: `${projResults.campaign_duration_days}d`, icon: <FiClock size={16} /> },
                      ].map((m, i) => (
                        <div key={i} className="bg-[#0F172A] rounded-lg p-4 text-center">
                          <div className="text-[#D4A853] flex justify-center mb-2">{m.icon}</div>
                          <p className="text-xl font-bold text-white font-['Lora',serif]">{m.value}</p>
                          <p className="text-xs text-gray-500 mt-1">{m.label}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ═══════════ REPLIES ═══════════ */}
        {activeTab === 'replies' && (
          <div className="space-y-6">
            <h2 className="text-2xl font-bold text-white font-['Lora',serif]">Reply Management</h2>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Input Panel */}
              <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-6 space-y-4">
                <h3 className="text-lg font-semibold text-white font-['Lora',serif]">Analyze Incoming Reply</h3>

                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Lead / Campaign Context</label>
                  <select value={replyLeadContext} onChange={e => setReplyLeadContext(e.target.value)}
                    className="w-full bg-[#0F172A] border border-gray-700 rounded-lg px-3 py-2 text-sm text-white focus:border-[#D4A853] focus:outline-none transition-all">
                    <option value="">Select a lead...</option>
                    {scoredLeads.filter(l => l.classification.toLowerCase().includes('qualified')).map(l => (
                      <option key={l.id} value={`${l.name} at ${l.company} (${l.title})`}>{l.name} - {l.company}</option>
                    ))}
                    {scoredLeads.filter(l => l.classification.toLowerCase().includes('qualified')).length === 0 && <option value="general">General inquiry</option>}
                  </select>
                </div>

                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Paste the Reply</label>
                  <textarea value={replyText} onChange={e => setReplyText(e.target.value)} rows={8} placeholder="Paste the prospect's reply here..."
                    className="w-full bg-[#0F172A] border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-[#D4A853] focus:ring-1 focus:ring-[#D4A853]/30 focus:outline-none transition-all resize-none" />
                </div>

                <BrassButton onClick={analyzeReply} disabled={loading.reply || !replyText.trim()}>
                  {loading.reply ? <span className="flex items-center gap-2"><Spinner className="w-4 h-4" /> Analyzing...</span> : <span className="flex items-center gap-1.5"><FiSearch size={14} /> Analyze Reply</span>}
                </BrassButton>

                {errors.reply && <InlineAlert type="error" message={errors.reply} />}
              </div>

              {/* Analysis Result */}
              <div className="space-y-4">
                {currentReply ? (
                  <>
                    {/* Sentiment */}
                    <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-6">
                      <div className="flex items-center justify-between mb-4">
                        <h3 className="text-lg font-semibold text-white font-['Lora',serif]">Analysis Result</h3>
                        <span className={`text-sm px-4 py-1.5 rounded-full border font-medium ${sentimentColor(currentReply.sentiment)}`}>{currentReply.sentiment}</span>
                      </div>

                      <div className="space-y-3">
                        <div>
                          <p className="text-xs text-gray-500 mb-1">Confidence</p>
                          <p className="text-sm text-white">{currentReply.confidence}</p>
                        </div>
                        <div>
                          <p className="text-xs text-gray-500 mb-1">Intent</p>
                          <p className="text-sm text-gray-300">{currentReply.intentSummary}</p>
                        </div>
                        <div>
                          <p className="text-xs text-gray-500 mb-2">Key Signals</p>
                          <div className="flex flex-wrap gap-1.5">
                            {currentReply.keySignals.map((s, i) => (
                              <span key={i} className="text-xs bg-[#0F172A] text-gray-300 px-2 py-1 rounded border border-gray-700/50">{s}</span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Action */}
                    <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-6">
                      <h4 className="text-sm font-semibold text-white mb-2">Recommended Action</h4>
                      <div className="flex items-center gap-2 mb-2">
                        <span className="text-sm font-bold text-[#D4A853]">{currentReply.action}</span>
                        {currentReply.includesBooking && <span className="text-xs bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-2 py-1 rounded-full flex items-center gap-1"><FiCalendar size={10} /> Booking Link</span>}
                      </div>
                      <p className="text-sm text-gray-400">{currentReply.actionReason}</p>
                    </div>

                    {/* Generated Response */}
                    <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-6">
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="text-sm font-semibold text-white">Generated Response</h4>
                        <div className="flex gap-2">
                          <button onClick={copyResponse}
                            className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-[#D4A853] transition-colors bg-[#0F172A] px-3 py-1.5 rounded-lg">
                            {copiedReply ? <><FiCheck size={12} /> Copied</> : <><FiCopy size={12} /> Copy</>}
                          </button>
                        </div>
                      </div>
                      <div className="bg-[#0F172A] rounded-lg p-4 space-y-2">
                        <p className="text-xs text-gray-500">Subject: <span className="text-gray-300">{currentReply.responseSubject}</span></p>
                        <div className="border-t border-gray-700/50 pt-2">
                          <p className="text-sm text-gray-300 whitespace-pre-line">{currentReply.responseBody}</p>
                        </div>
                      </div>
                      <div className="flex items-center justify-between mt-3 text-xs text-gray-500">
                        <span>Follow-up: {currentReply.followUpDate}</span>
                        <span className={`px-2 py-0.5 rounded ${currentReply.priority.toLowerCase() === 'high' ? 'bg-rose-500/10 text-rose-400' : currentReply.priority.toLowerCase() === 'medium' ? 'bg-amber-500/10 text-amber-400' : 'bg-gray-500/10 text-gray-400'}`}>
                          {currentReply.priority} Priority
                        </span>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl p-12 text-center">
                    <FiMessageSquare className="mx-auto mb-3 text-gray-600" size={40} />
                    <p className="text-gray-500 text-sm">Paste a reply and click Analyze to see results here.</p>
                  </div>
                )}
              </div>
            </div>

            {/* Reply History */}
            {replyHistory.length > 0 && (
              <div className="bg-[#1E293B] border border-[#D4A853]/20 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-gray-700/50">
                  <h3 className="text-lg font-semibold text-white font-['Lora',serif]">Reply History</h3>
                </div>
                <div className="divide-y divide-gray-700/30">
                  {replyHistory.map(entry => (
                    <div key={entry.id} className="px-6 py-4 flex items-center justify-between hover:bg-[#D4A853]/5 transition-colors cursor-pointer" onClick={() => setCurrentReply(entry)}>
                      <div className="flex items-center gap-4">
                        <span className={`text-xs px-3 py-1 rounded-full border font-medium ${sentimentColor(entry.sentiment)}`}>{entry.sentiment}</span>
                        <div>
                          <p className="text-sm text-white font-medium">{entry.leadName}</p>
                          <p className="text-xs text-gray-500 truncate max-w-md">{entry.replyText.substring(0, 80)}...</p>
                        </div>
                      </div>
                      <div className="text-xs text-gray-500">{entry.timestamp}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-gray-800 mt-12 py-6">
        <div className="max-w-[1440px] mx-auto px-6 flex items-center justify-between text-xs text-gray-600">
          <span className="font-['Rubik',sans-serif]">Pipeline Predictability System</span>
          <span className="font-['Rubik',sans-serif]">Powered by Lyzr</span>
        </div>
      </footer>
    </div>
  )
}
