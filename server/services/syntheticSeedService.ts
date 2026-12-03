import crypto from 'node:crypto';
import * as XLSX from 'xlsx';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { proposeCampaignsFromCorrelations } from './campaignTwinService.ts';
import { parseConfirmedCaseFiles, registerCaseFileIntake } from './caseParsingService.ts';
import { askCopilot, createCopilotSession } from './copilotService.ts';
import { captureInfrastructureFingerprint } from './fingerprintService.ts';
import { assessWebsiteImpersonation } from './impersonationService.ts';
import { ingestNcrpSpreadsheet } from './ingestionService.ts';
import { classifyIndicatorLocally } from './localAiService.ts';
import { processDocumentOcr } from './ocrService.ts';
import { analyzePaymentForIndicator } from './paymentAnalysisService.ts';
import { runRiskAssessment } from './riskEngineService.ts';

export async function seedSyntheticDemoDataset(actorUserId: string, actorUsername: string): Promise<Record<string, unknown>> {
  const db = getDb();
  const now = new Date().toISOString();

  // 1. Seed synthetic internal watchlist entries clearly flagged is_synthetic = 1
  const insertWatch = db.prepare(`
    INSERT OR IGNORE INTO known_internal_watchlist (
      id, indicator_type, normalized_value, status, category, reason, source_reference, is_synthetic, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);

  insertWatch.run(
    crypto.randomUUID(),
    'domain',
    'sbi-kyc-update.example.net',
    'Blacklisted',
    'fake_banking',
    'SYNTHETIC DEMO WATCHLIST: Simulated SBI KYC phishing portal.',
    'SYNTHETIC_TN_CYBER_LIST_2026',
    now
  );
  insertWatch.run(
    crypto.randomUUID(),
    'upi_id',
    'kycverify99@okaxis',
    'Blacklisted',
    'fraudulent_payment',
    'SYNTHETIC DEMO WATCHLIST: Repeated mule UPI identifier across synthetic NCRP complaints.',
    'SYNTHETIC_NPCI_MULE_FEED',
    now
  );
  insertWatch.run(
    crypto.randomUUID(),
    'domain',
    'docs.example.org',
    'Whitelisted',
    'benign_legitimate',
    'SYNTHETIC DEMO WATCHLIST: Benign documentation test domain.',
    'SYNTHETIC_ALLOWLIST',
    now
  );

  // 2. Build a synthetic NCRP spreadsheet including District column (Chennai has >= 5 rows; Coimbatore/Madurai < 5 to show privacy suppression)
  const syntheticRows = [
    {
      Complaint_ID: 'SYN-NCRP-2026-001',
      Complaint_Date: '2026-11-18',
      District: 'Chennai',
      Crime_Additional_Information:
        'Victim received SMS to update SBI KYC at https://sbi-kyc-update.example.net/login and paid Rs 4999 to kycverify99@okaxis via UPI QR. Contacted by +919840112233.',
      Suspect_Details: 'Website https://sbi-kyc-update.example.net/login | UPI kycverify99@okaxis | Phone +919840112233',
    },
    {
      Complaint_ID: 'SYN-NCRP-2026-002',
      Complaint_Date: '2026-11-19',
      District: 'Chennai',
      Crime_Additional_Information:
        'Complainant tricked by fake bank KYC link https://sbi-kyc-update.example.net/verify and transferred Rs 15000 to kycverify99@okaxis and backup UPI helpdesk77@ybl.',
      Suspect_Details: 'Telegram @kyc_support_demo | UPI kycverify99@okaxis',
    },
    {
      Complaint_ID: 'SYN-NCRP-2026-003',
      Complaint_Date: '2026-11-20',
      District: 'Chennai',
      Crime_Additional_Information:
        'Fake stock trading group on Telegram https://t.me/alpha_profit_demo promising 200% guaranteed returns. Directed victim to https://alpha-trade.example.com/deposit accepting USDT TRC20 wallet TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE.',
      Suspect_Details: 'https://alpha-trade.example.com | WhatsApp https://wa.me/919876543210',
    },
    {
      Complaint_ID: 'SYN-NCRP-2026-004',
      Complaint_Date: '2026-11-21',
      District: 'Chennai',
      Crime_Additional_Information:
        'Advance-fee instant loan scam via https://fast-rupee-loan.example.com asking processing fee via Google Play gift card and IMPS to personal savings account. Helpline +919876543210.',
      Suspect_Details: 'Email support@fast-rupee-loan.example.com | Instagram @fastrupee_demo',
    },
    {
      Complaint_ID: 'SYN-NCRP-2026-005',
      Complaint_Date: '2026-11-22',
      District: 'Chennai',
      Crime_Additional_Information:
        'Fake TN Police cyber verification portal https://tnpolice-verify.example.org demanding urgent fine payment via UPI officerpay@paytm.',
      Suspect_Details: 'https://tnpolice-verify.example.org | officerpay@paytm',
    },
    {
      Complaint_ID: 'SYN-NCRP-2026-006',
      Complaint_Date: '2026-11-23',
      District: 'Coimbatore',
      Crime_Additional_Information:
        'Benign reference portal mistakenly reported by caller: https://docs.example.org/help. No payment requested.',
      Suspect_Details: 'https://docs.example.org',
    },
    {
      Complaint_ID: 'SYN-NCRP-2026-007',
      Complaint_Date: '2026-11-23',
      District: 'Coimbatore',
      Crime_Additional_Information:
        'Second fake KYC alert pointing to https://sbi-kyc-update.example.net/otp and UPI kycverify99@okaxis from Coimbatore caller.',
      Suspect_Details: 'https://sbi-kyc-update.example.net/otp | kycverify99@okaxis',
    },
    {
      Complaint_ID: 'SYN-NCRP-2026-008',
      Complaint_Date: '2026-11-24',
      District: 'Madurai',
      Crime_Additional_Information:
        'Caller in Madurai received impersonation SMS matching https://tnpolice-verify.example.org demanding UPI settlement to officerpay@paytm.',
      Suspect_Details: 'https://tnpolice-verify.example.org | officerpay@paytm',
    },
  ];

  const ws = XLSX.utils.json_to_sheet(syntheticRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'NCRP_Synthetic');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const ingestionRes = ingestNcrpSpreadsheet({
    buffer: buf,
    filename: 'synthetic_ncrp_demo_2026.xlsx',
    mapping: {
      complaintId: 'Complaint_ID',
      complaintDate: 'Complaint_Date',
      crimeAdditionalInfo: 'Crime_Additional_Information',
      suspectDetails: 'Suspect_Details',
      locationDistrict: 'District',
    },
    actorUserId,
    actorUsername,
    isSynthetic: true,
  });

  // Run payment analysis + risk engine + local AI + v2 impersonation & infrastructure fingerprint baselines
  const inds = db.prepare('SELECT id, indicator_type, normalized_value FROM indicators WHERE is_synthetic = 1').all() as Array<{
    id: string;
    indicator_type: string;
    normalized_value: string;
  }>;

  let firstPhishDomainId: string | null = null;
  for (const ind of inds) {
    if (ind.indicator_type === 'domain' || ind.indicator_type === 'url' || ind.indicator_type === 'upi_id') {
      analyzePaymentForIndicator({ indicatorId: ind.id, actorUserId, actorUsername });
      runRiskAssessment({ indicatorId: ind.id, actorUserId, actorUsername });
      await classifyIndicatorLocally({ indicatorId: ind.id, actorUserId, actorUsername });
    }
    if (ind.indicator_type === 'domain') {
      if (!firstPhishDomainId && ind.normalized_value.includes('sbi-kyc')) {
        firstPhishDomainId = ind.id;
      }
      const existingImp = db.prepare('SELECT id FROM impersonation_assessments WHERE indicator_id = ? LIMIT 1').get(ind.id);
      if (!existingImp) {
        try {
          assessWebsiteImpersonation({ indicatorId: ind.id, actorUserId, actorUsername });
        } catch {
          // ignore if no reference matches
        }
      }
      const existingFp = db.prepare('SELECT id FROM infrastructure_fingerprints WHERE indicator_id = ? LIMIT 1').get(ind.id);
      if (!existingFp) {
        try {
          await captureInfrastructureFingerprint({ indicatorId: ind.id, actorUserId, actorUsername, refreshEnrichment: false });
        } catch {
          // ignore
        }
      }
    }
  }

  // Propose initial Fraud Campaign Digital Twins from correlation clusters
  const proposedCampaigns = proposeCampaignsFromCorrelations({ actorUserId, actorUsername });

  // 3. Seed a synthetic Case CoWork case with CDR + Bank Statement CSVs + Bilingual Tamil/English OCR SVG evidence
  const existingCase = db.prepare("SELECT id FROM cases WHERE crime_number = 'CR-SYN-2026-104'").get() as { id: string } | undefined;
  let caseId = existingCase?.id;
  if (!caseId) {
    caseId = crypto.randomUUID();
    db.prepare(`
      INSERT INTO cases (id, crime_number, incident_date, station, district, description, assigned_folder_label, status, created_by, created_at, updated_at)
      VALUES (?, 'CR-SYN-2026-104', '2026-11-18', 'Chennai Cyber Crime PS', 'Chennai', 'SYNTHETIC DEMO CASE: KYC phishing & mule UPI account trail', '/synthetic_evidence/CR-SYN-2026-104', 'open', ?, ?, ?)
    `).run(caseId, actorUserId, now, now);

    const cdrCsv = [
      'TELECOM OPERATOR CDR EXTRACT - SYNTHETIC DEMO',
      'CONFIDENTIAL - GENERATED FOR HACKATHON DEMO',
      'Calling_Number,Called_Number,Date_Time,Duration_Sec,Call_Type,IMEI,IMSI,Cell_ID,Tower_Location',
      '9840112233,9876543210,2026-11-18T02:14:00Z,142,OUTGOING,358912090123456,404400112233445,404-40-101,T Nagar Chennai',
      '9840112233,9876543210,2026-11-18T03:05:00Z,95,OUTGOING,358912090123456,404400112233445,404-40-101,T Nagar Chennai',
      '9840112233,9123456780,2026-11-18T11:20:00Z,210,INCOMING,358912090123456,404400112233445,404-40-108,Adyar Chennai',
      '9840112233,9876543210,2026-11-19T02:45:00Z,60,CALL_FORWARD,358912090123456,404400112233445,404-40-101,T Nagar Chennai',
    ].join('\n');

    const bankCsv = [
      'Date,Narration,Debit,Credit,Balance,Mode,Counterparty,UPI_Ref',
      '2026-11-18T11:24:00Z,UPI/CR/kycverify99@okaxis/KYC,0,15000,15500,UPI,Victim-A,UTR99110022',
      '2026-11-18T11:29:00Z,IMPS/DR/Mule-Transfer/9988,15000,0,500,IMPS,Mule-Acct-7781,UTR99110099',
      '2026-11-19T14:10:00Z,UPI/CR/helpdesk77@ybl,0,25000,25500,UPI,Victim-B,UTR99110211',
      '2026-11-19T14:18:00Z,ATM/WDL/RoundAmount,25000,0,500,ATM,Self,ATM4421',
    ].join('\n');

    const inv = registerCaseFileIntake({
      caseId,
      files: [
        { originalname: 'synthetic_cdr_9840112233.csv', buffer: Buffer.from(cdrCsv, 'utf8'), size: Buffer.byteLength(cdrCsv) },
        { originalname: 'synthetic_bank_mule_acct.csv', buffer: Buffer.from(bankCsv, 'utf8'), size: Buffer.byteLength(bankCsv) },
      ],
      actorUserId,
      actorUsername,
    });

    parseConfirmedCaseFiles({
      caseId,
      fileIds: inv.map((i) => i.id),
      actorUserId,
      actorUsername,
    });

    // Seed a bilingual English + Tamil synthetic SMS/payment screenshot SVG for E07 OCR workbench
    const tamilSmsSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="840" height="300" viewBox="0 0 840 300">',
      '<rect width="840" height="300" fill="#0f172a"/>',
      '<text x="40" y="54" fill="#f8fafc" font-size="18" font-family="sans-serif">SYNTHETIC LURE SCREENSHOT (EN + TAMIL)</text>',
      '<text x="40" y="102" fill="#fbbf24" font-size="16" font-family="sans-serif">அவசர வங்கி கேஒய்சி அறிவிப்பு: கணக்கு முடக்கப்பட்டது</text>',
      '<text x="40" y="148" fill="#93c5fd" font-size="16" font-family="sans-serif">Verify immediately at https://sbi-kyc-update.example.net/login</text>',
      '<text x="40" y="196" fill="#fca5a5" font-size="16" font-family="sans-serif">கட்டணம் அனுப்ப UPI: kycverify99@okaxis · உதவி: +919840112233</text>',
      '</svg>',
    ].join('');

    await processDocumentOcr({
      buffer: Buffer.from(tamilSmsSvg, 'utf8'),
      filename: 'synthetic_tamil_kyc_sms_screenshot.svg',
      mimeType: 'image/svg+xml',
      caseId,
      actorUserId,
      actorUsername,
    });
  }

  // 4. Seed one grounded Copilot briefing session if none exist
  const copilotCount = (db.prepare('SELECT COUNT(*) as c FROM copilot_sessions').get() as { c: number }).c;
  if (copilotCount === 0 && firstPhishDomainId) {
    const sess = createCopilotSession({
      userId: actorUserId,
      title: 'SYN-2026 SBI KYC Impersonation Brief',
      caseId,
      indicatorId: firstPhishDomainId,
    });
    await askCopilot({
      sessionId: String(sess.id),
      question: 'Why was sbi-kyc-update.example.net flagged high risk and which complaints or campaigns link to kycverify99@okaxis?',
      actorUserId,
      actorUsername,
    });
  }

  recordAuditEvent({
    actorUserId,
    actorUsername,
    action: 'SYNTHETIC_DEMO_SEEDED',
    entityType: 'system',
    entityId: 'synthetic_seed',
    details: {
      complaints: ingestionRes.successfulRows,
      indicators: inds.length,
      proposedCampaigns: proposedCampaigns.length,
      caseId,
    },
  });

  return {
    message: 'Synthetic demo dataset loaded (strictly labelled as synthetic).',
    complaintsImported: ingestionRes.successfulRows,
    indicatorsProcessed: inds.length,
    proposedCampaigns: proposedCampaigns.length,
    syntheticCaseId: caseId,
  };
}
