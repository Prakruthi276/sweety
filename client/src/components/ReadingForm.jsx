import { useState } from 'react';
import FormField from './FormField.jsx';
import { SLOTS, validateReading } from '../lib/validateReading';
import { parseApiError } from '../lib/errors';
import { todayLocal } from '../lib/dates';

// `initial` is a reading when editing, or null/undefined when adding.
// `onSubmit(values)` must return a promise that resolves to { reading, alerts }.
export default function ReadingForm({ initial, onSubmit, onCancel }) {
  const editing = Boolean(initial?.id);
  const [values, setValues] = useState({
    date: initial?.date ?? todayLocal(),
    slot: initial?.slot ?? 'MORNING_FASTING',
    value: initial?.value ?? '',
    foodNote: initial?.foodNote ?? '',
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [alerts, setAlerts] = useState([]);

  const change = (e) => setValues((v) => ({ ...v, [e.target.name]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setFormError('');
    setAlerts([]);

    const found = validateReading(values, todayLocal());
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSaving(true);
    try {
      const payload = {
        date: values.date,
        slot: values.slot,
        value: Number(values.value),
        ...(values.foodNote.trim() && { foodNote: values.foodNote.trim() }),
      };
      const result = await onSubmit(payload);
      // onSubmit resolves to { reading, alerts } from the API
      if (result?.alerts?.length > 0) {
        setAlerts(result.alerts);
      }
      if (!editing) setValues((v) => ({ ...v, value: '', foodNote: '' }));
    } catch (err) {
      const { message, fields } = parseApiError(err);
      setErrors(fields);
      setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  const dismissAlerts = () => setAlerts([]);

  return (
    <>
      <form className="card" onSubmit={submit} noValidate>
        <h2>{editing ? 'Edit reading' : 'Add a reading'}</h2>
        {formError && <p className="alert" role="alert">{formError}</p>}

        <FormField id="date" label="Date" error={errors.date}>
          <input id="date" name="date" type="date" value={values.date} max={todayLocal()}
                 onChange={change} aria-invalid={Boolean(errors.date)} />
        </FormField>

        <FormField id="slot" label="Time slot" error={errors.slot}>
          <select id="slot" name="slot" value={values.slot} onChange={change}>
            {SLOTS.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </FormField>

        <FormField id="value" label="Glucose value (mg/dl)" error={errors.value}>
          <input id="value" name="value" type="number" inputMode="numeric" placeholder="e.g. 110"
                 value={values.value} onChange={change} aria-invalid={Boolean(errors.value)} />
        </FormField>

        <FormField id="foodNote" label="What did you eat? (optional)" error={errors.foodNote}>
          <input
            id="foodNote"
            name="foodNote"
            type="text"
            placeholder="e.g. rice and dal, 2 chapatis with sabzi"
            value={values.foodNote}
            onChange={change}
            maxLength={300}
            aria-invalid={Boolean(errors.foodNote)}
          />
        </FormField>

        <div className="actions">
          <button type="submit" disabled={saving}>
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Add reading'}
          </button>
          {editing && (
            <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
          )}
        </div>
      </form>

      {alerts.length > 0 && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="alert-title">
          <div className="modal-box">
            <h3 id="alert-title" className="modal-title">Health Alerts</h3>
            <ul className="alert-list">
              {alerts.map((a, i) => (
                <li key={i} className={`alert-item alert-item--${severityClass(a.type)}`}>
                  {a.message}
                </li>
              ))}
            </ul>
            <p className="modal-disclaimer">
              These alerts are informational only. Always consult your doctor for medical advice.
            </p>
            <div className="actions">
              <button type="button" onClick={dismissAlerts}>Got it</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function severityClass(type) {
  if (type === 'SEVERE_LOW' || type === 'SEVERE_HIGH') return 'critical';
  if (type === 'DIABETIC' || type === 'LOW') return 'high';
  if (type === 'PREDIABETIC') return 'medium';
  return 'info'; // trend alerts
}
