import React, { useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { track } from '@vercel/analytics';
import { submitProInterest } from '../services/api';

interface Props {
  requestKind: 'agency_alert' | 'corridor_alert' | 'state_alert' | 'pro_batch_api';
  targetSlug?: string;
  targetLabel?: string;
  lat?: number;
  lon?: number;
  radiusM?: number;
  incidentDate?: string;
  heading?: string;
  subheading?: string;
}

const ROLES: { key: string; label: string }[] = [
  { key: 'defense_counsel', label: 'Defense Counsel' },
  { key: 'investigator', label: 'Investigator' },
  { key: 'journalist', label: 'Journalist' },
  { key: 'driver_pro', label: 'Driver / Civic' },
];

/**
 * Reusable inline interest/alert signup for agency policy alerts, corridor monitoring, and Pro batch lookups.
 */
export function ProMonitorForm({
  requestKind,
  targetSlug,
  targetLabel,
  lat,
  lon,
  radiusM,
  incidentDate,
  heading = '🔔 Track Policy Changes or Request Multi-Intersection Pro Batch',
  subheading = 'Get alerted if retention limits, external sharing partners, or nearby cameras change — or join the Law Firm / Pro Batch & Historical Snapshot beta.',
}: Props) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [org, setOrg] = useState('');
  const [role, setRole] = useState('defense_counsel');
  const [kind, setKind] = useState<'agency_alert' | 'corridor_alert' | 'state_alert' | 'pro_batch_api'>(requestKind);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const handleSubmit = async () => {
    setErrMsg(null);
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@') || !trimmed.includes('.')) {
      setErrMsg('Please enter a valid email address.');
      return;
    }
    setSubmitting(true);
    try {
      const resp = await submitProInterest({
        email: trimmed,
        organization: org.trim() || undefined,
        role_type: role,
        request_kind: kind,
        target_slug: targetSlug,
        target_label: targetLabel,
        lat,
        lon,
        radius_m: radiusM,
        incident_date: incidentDate || undefined,
        notes: notes.trim() || undefined,
      });
      setDoneMsg(resp.message);
      try {
        track('pro_interest_submitted', { kind, role });
      } catch {}
    } catch (e: any) {
      setErrMsg(e?.message || 'Unable to register alert right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={styles.box}>
      <TouchableOpacity
        style={styles.headerRow}
        onPress={() => setOpen(v => !v)}
        activeOpacity={0.8}
      >
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{heading}</Text>
          <Text style={styles.sub}>{subheading}</Text>
        </View>
        <Text style={styles.toggleText}>{open ? '▲ Hide' : 'Configure →'}</Text>
      </TouchableOpacity>

      {open && (
        <View style={styles.form}>
          {doneMsg ? (
            <View style={styles.successBox}>
              <Text style={styles.successText}>✓ {doneMsg}</Text>
            </View>
          ) : (
            <>
              <View style={styles.chipRow}>
                {[
                  {
                    key: requestKind === 'pro_batch_api' ? 'agency_alert' : requestKind,
                    label:
                      requestKind === 'agency_alert'
                        ? 'Agency Change Alerts'
                        : requestKind === 'state_alert'
                          ? `${targetSlug && targetSlug !== 'ALL' ? targetSlug : 'All States'} High-Severity Alerts`
                          : 'Corridor Camera Alerts',
                  },
                  { key: 'pro_batch_api', label: 'Pro Multi-Stop Batch / API Beta' },
                ].map(opt => (
                  <TouchableOpacity
                    key={opt.key}
                    style={[styles.chip, kind === opt.key && styles.chipActive]}
                    onPress={() => setKind(opt.key as any)}
                  >
                    <Text style={[styles.chipText, kind === opt.key && styles.chipTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.chipRow}>
                {ROLES.map(r => (
                  <TouchableOpacity
                    key={r.key}
                    style={[styles.chip, role === r.key && styles.chipActive]}
                    onPress={() => setRole(r.key)}
                  >
                    <Text style={[styles.chipText, role === r.key && styles.chipTextActive]}>
                      {r.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.inputGrid}>
                <TextInput
                  style={styles.input}
                  placeholder="Work or personal email *"
                  placeholderTextColor="#64748b"
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                />
                <TextInput
                  style={styles.input}
                  placeholder="Firm / Organization / Office (optional)"
                  placeholderTextColor="#64748b"
                  value={org}
                  onChangeText={setOrg}
                />
              </View>

              {kind === 'pro_batch_api' && (
                <TextInput
                  style={styles.input}
                  placeholder="Optional: historical arrest dates needed, multi-stop routes, or API volume"
                  placeholderTextColor="#64748b"
                  value={notes}
                  onChangeText={setNotes}
                />
              )}

              {errMsg && <Text style={styles.errText}>⚠️ {errMsg}</Text>}

              <TouchableOpacity
                style={[styles.submitBtn, submitting && { opacity: 0.7 }]}
                onPress={handleSubmit}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#0d0d1e" />
                ) : (
                  <Text style={styles.submitBtnText}>
                    {kind === 'pro_batch_api' ? 'Join Pro Batch & Historical Archive Beta' : 'Enable Free Change Alerts'}
                  </Text>
                )}
              </TouchableOpacity>
            </>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: '#11132b',
    borderWidth: 1,
    borderColor: '#3b82f655',
    borderRadius: 12,
    padding: 13,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  title: { color: '#e2e8f0', fontSize: 13.5, fontWeight: '800' },
  sub: { color: '#94a3b8', fontSize: 11.5, marginTop: 2, lineHeight: 16 },
  toggleText: { color: '#60a5fa', fontSize: 12, fontWeight: '700' },
  form: { gap: 8, paddingTop: 6, borderTopWidth: 1, borderTopColor: '#1e293b' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#334155',
    backgroundColor: '#0b0c1c',
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipActive: { borderColor: '#E8C97A', backgroundColor: '#E8C97A22' },
  chipText: { color: '#94a3b8', fontSize: 11.5, fontWeight: '600' },
  chipTextActive: { color: '#E8C97A', fontWeight: '700' },
  inputGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: {
    flex: 1,
    minWidth: 210,
    backgroundColor: '#0b0c1c',
    borderWidth: 1,
    borderColor: '#262848',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: '#f8fafc',
    fontSize: 12.5,
  },
  errText: { color: '#fca5a5', fontSize: 12 },
  submitBtn: {
    backgroundColor: '#E8C97A',
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 14,
    alignItems: 'center',
    alignSelf: 'flex-start',
  },
  submitBtnText: { color: '#0d0d1e', fontSize: 12.5, fontWeight: '800' },
  successBox: {
    backgroundColor: '#14532d55',
    borderWidth: 1,
    borderColor: '#22c55e66',
    borderRadius: 8,
    padding: 10,
  },
  successText: { color: '#86efac', fontSize: 12.5, fontWeight: '700' },
});
