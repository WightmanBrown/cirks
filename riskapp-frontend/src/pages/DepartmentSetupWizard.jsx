// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// pages/DepartmentSetupWizard.jsx — "Set up services": a short walkthrough that
// gives a department its business services.
// URL: /departments/:id/services, started from "Set up services" on the
// department's page (/wizard/department now redirects to /departments).
// Steps (kept in memory only, so a reload starts again at the first):
//   1. Service template (optional) — pick one or more ARCHETYPES to see
//      example services.
//   2. Services — add examples, adopt services other departments share, add
//      your own, edit or remove what is there. Every add/edit/remove is saved
//      at once; there is no final "save".
//   3. Done — a summary and where to go next.
// Who: the route is open to any signed-in user (App.jsx); the page shows a
// CapabilityGate unless the reader has departments.write. The API is the real
// authority and has its own checks: creating, editing and deleting services
// need the services capabilities, deleting also needs to be the owning
// department (or admin), and adopting is limited by role.
// API: getDepartment (GET /departments/:id, for the name); getBusinessServices
// and getSharedServices (GET /services and /services/shared, ?for_dept=);
// createBusinessService (POST /services), updateBusinessService (PUT
// /services/:id), deleteBusinessService (DELETE /services/:id), adoptService
// (POST /services/:id/adopt).
// Built from: Shell, BackButton, CapabilityGate, HelpDot, StepIndicator (below).
import { HelpDot } from '../components/HelpDot';
import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getDepartment, getBusinessServices, getSharedServices, createBusinessService, updateBusinessService, deleteBusinessService, adoptService } from '../api';
import { useAuth } from '../context/AuthContext';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { CapabilityGate } from '../components/CapabilityGate';
import styles from './DepartmentSetupWizard.module.css';

// ── Archetype catalogue ──────────────────────────────────────────────────────

// The service templates: each a kind of department with example services
// (name and description) the user can add with one click. Fixed in the code;
// nothing here is stored except the services the user actually adds.
const ARCHETYPES = [
  {
    id: 'it',
    label: 'IT / Technology',
    description: 'Infrastructure, systems, and technical services',
    examples: [
      { name: 'Email and Collaboration', description: 'Provision and support of email, calendar, and collaboration tools such as Microsoft 365 or Google Workspace.' },
      { name: 'Network Infrastructure', description: 'Management of internal and external network connectivity, firewalls, and switches.' },
      { name: 'Identity and Access Management', description: 'Provisioning, management, and deprovisioning of user accounts and access rights across systems.' },
      { name: 'IT Service Desk', description: 'First and second-line support for staff experiencing technical issues or requesting IT services.' },
      { name: 'Server and Storage Management', description: 'Provision, maintenance, and monitoring of on-premises and cloud servers and storage.' },
      { name: 'Endpoint Device Management', description: 'Procurement, configuration, and lifecycle management of laptops, desktops, and mobile devices.' },
      { name: 'Business Application Support', description: 'Support and maintenance of line-of-business applications used by operational teams.' },
      { name: 'Backup and Recovery', description: 'Scheduled backup of critical systems and data, with tested recovery procedures.' },
      { name: 'Cybersecurity Operations', description: 'Monitoring for threats, vulnerability management, and incident response.' },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    description: 'Financial transactions, reporting, and compliance',
    examples: [
      { name: 'Accounts Payable', description: 'Processing of supplier invoices and payment runs in accordance with agreed payment terms.' },
      { name: 'Accounts Receivable', description: 'Invoicing customers and managing the collection of outstanding debts.' },
      { name: 'Payroll Processing', description: 'Calculation and payment of employee salaries, expenses, and statutory deductions.' },
      { name: 'Financial Reporting', description: 'Production of management accounts, statutory accounts, and regulatory financial returns.' },
      { name: 'Procurement', description: 'Management of supplier relationships, tendering processes, and purchase orders.' },
      { name: 'Treasury Management', description: 'Management of cash flow, banking relationships, and investment of surplus funds.' },
      { name: 'Expense Management', description: 'Processing and reimbursement of staff expense claims against agreed policy.' },
      { name: 'Budget Management', description: 'Annual budget setting, in-year monitoring, and variance reporting across cost centres.' },
    ],
  },
  {
    id: 'hr',
    label: 'HR / People',
    description: 'Employee lifecycle and people services',
    examples: [
      { name: 'Recruitment and Onboarding', description: 'Advertising vacancies, managing applications, conducting interviews, and inducting new employees.' },
      { name: 'Employee Relations', description: 'Management of grievance, disciplinary, and performance processes in line with employment law.' },
      { name: 'Learning and Development', description: 'Delivery of training programmes, mandatory compliance training, and career development pathways.' },
      { name: 'HR Information System', description: 'Maintenance of the HR database including employment records, contracts, and absence data.' },
      { name: 'Absence Management', description: 'Monitoring, recording, and management of employee sickness, leave, and flexible working.' },
      { name: 'Payroll Administration', description: 'Input of payroll changes: new starters, leavers, salary changes, and benefit elections.' },
      { name: 'Workforce Planning', description: 'Analysis of workforce data to support headcount planning and organisational design.' },
    ],
  },
  {
    id: 'legal',
    label: 'Legal / Compliance',
    description: 'Legal risk, contracts, and regulatory obligations',
    examples: [
      { name: 'Contract Management', description: 'Drafting, reviewing, and maintaining contracts with customers, suppliers, and partners.' },
      { name: 'Regulatory Compliance Monitoring', description: 'Tracking applicable legislation and coordinating internal compliance activities.' },
      { name: 'Data Protection / GDPR', description: 'Ensuring lawful processing of personal data, managing subject access requests, and maintaining records of processing.' },
      { name: 'Legal Advisory Services', description: 'Legal advice and representation across the organisation on commercial and employment matters.' },
      { name: 'Policy Management', description: 'Development, maintenance, and communication of organisational policies and procedures.' },
      { name: 'Insurance Management', description: 'Procurement and management of the organisation\'s insurance portfolio.' },
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    description: 'Core service delivery and operational processes',
    examples: [
      { name: 'Supply Chain Management', description: 'Management of supplier relationships, stock levels, and procurement of goods for operational delivery.' },
      { name: 'Quality Assurance', description: 'Monitoring and improvement of service and product quality against defined standards.' },
      { name: 'Facilities Management', description: 'Management of office and operational premises including maintenance, cleaning, and security.' },
      { name: 'Health and Safety', description: 'Management of workplace health and safety risks, incident reporting, and HSE compliance.' },
      { name: 'Business Continuity', description: 'Planning and testing of arrangements to maintain critical services during disruption.' },
      { name: 'Logistics and Distribution', description: 'Management of the movement of goods and materials to and from operational sites.' },
    ],
  },
  {
    id: 'comms',
    label: 'Communications',
    description: 'Brand, media, and stakeholder communications',
    examples: [
      { name: 'Website and Digital Channels', description: 'Management and content publishing for the organisation\'s public-facing website and digital platforms.' },
      { name: 'Internal Communications', description: 'Production and distribution of internal communications to keep staff informed.' },
      { name: 'Press and Media Relations', description: 'Management of journalist relationships and handling of media enquiries and press releases.' },
      { name: 'Social Media Management', description: 'Publishing and monitoring of the organisation\'s presence on social media platforms.' },
      { name: 'Brand Management', description: 'Maintenance of brand guidelines and oversight of their application across all materials.' },
      { name: 'Events Management', description: 'Planning and delivery of external events, conferences, and stakeholder engagement activities.' },
    ],
  },
  {
    id: 'customer',
    label: 'Customer Services',
    description: 'Customer-facing interactions and support',
    examples: [
      { name: 'Customer Contact Centre', description: 'Telephone, email, and webchat support for customers with queries, complaints, or requests.' },
      { name: 'Complaint Handling', description: 'Formal investigation and resolution of customer complaints in line with regulatory requirements.' },
      { name: 'Customer Onboarding', description: 'End-to-end process for registering and activating new customers or service users.' },
      { name: 'Account Management', description: 'Relationship management for key customers, including regular reviews and escalation handling.' },
      { name: 'Self-Service Portal', description: 'Online portal allowing customers to manage accounts and raise requests without staff assistance.' },
    ],
  },
  {
    id: 'data',
    label: 'Data / Analytics',
    description: 'Data assets, reporting, and analytical services',
    examples: [
      { name: 'Data Platform / Warehouse', description: 'Central repository for structured data from across the organisation, supporting reporting and analysis.' },
      { name: 'Business Intelligence and Reporting', description: 'Production of dashboards, reports, and analysis to support management decision-making.' },
      { name: 'Data Governance', description: 'Definition and enforcement of data quality, ownership, classification, and lifecycle standards.' },
      { name: 'Master Data Management', description: 'Management of critical reference data such as customer, product, and supplier records.' },
      { name: 'Data Engineering', description: 'Development and maintenance of data pipelines, ETL processes, and data integration services.' },
    ],
  },
  {
    id: 'public',
    label: 'Public / Social Services',
    description: 'Direct delivery of public-facing or citizen services',
    examples: [
      { name: 'Benefits Administration', description: 'Assessment, award, and payment of financial benefits or entitlements to eligible individuals.' },
      { name: 'Case Management', description: 'End-to-end management of individual cases from intake through to resolution or closure.' },
      { name: 'Safeguarding Services', description: 'Identification, assessment, and management of risk to vulnerable individuals or groups.' },
      { name: 'Licensing and Permits', description: 'Processing applications for and issuing of licences, permits, and certificates.' },
      { name: 'Grant Management', description: 'Administration of grant funding from application through to payment and post-award monitoring.' },
      { name: 'Enquiry and Information Service', description: 'Providing the public with information, signposting, and general assistance via multiple channels.' },
    ],
  },
];

// Step numbers. They start at 2 because the wizard once had a first step that
// created the department (now done on the Organisation page); StepIndicator
// shows them to the user as 1 and 2.
const STEP_TYPE     = 2;
const STEP_SERVICES = 3;
const STEP_DONE     = 4;

// ── Step indicator (wizard steps only: Service Template → Services) ──────────

// The "1 Service Template — 2 Services" progress bar. Prop step: the number
// shown to the user (1 or 2), not a STEP_ constant. No state.
function StepIndicator({ step }) {
  const steps = ['Service Template', 'Services'];
  return (
    <div className={styles.stepIndicator}>
      {steps.map((label, i) => {
        const num    = i + 1;
        const done   = step > num;
        const active = step === num;
        return (
          <div key={label} className={styles.stepItem}>
            <div className={done ? styles.stepDotDone : active ? styles.stepDotActive : styles.stepDot}>
              {done ? '✓' : num}
            </div>
            <span className={active ? styles.stepLabelActive : styles.stepLabel}>{label}</span>
            {i < steps.length - 1 && <div className={done ? styles.stepLineDone : styles.stepLine} />}
          </div>
        );
      })}
    </div>
  );
}

// ── Main wizard ──────────────────────────────────────────────────────────────

// The wizard. No props; the department id comes from the address. State:
// step (which screen), deptName and loadError (from loading the department),
// archetypeIds (templates picked), services (this department's services, own
// and adopted), sharedFromOthers (other departments' shared services not yet
// adopted), the add-your-own form fields, which item is being added/adopted/
// edited/deleted (to show "…" on that button), editDraft (the edit form), and
// error (the last failed save, shown above the list).
export function DepartmentSetupWizard() {
  const { hasCapability } = useAuth();
  const navigate  = useNavigate();
  // The department comes from the route: the walkthrough is started from that
  // department's page (Organisation), which is the one place departments are
  // listed, created, edited and removed.
  const { id: deptId } = useParams();

  const [step,         setStep]         = useState(STEP_TYPE);
  const [deptName,     setDeptName]     = useState('');
  const [loadError,    setLoadError]    = useState('');
  const [archetypeIds, setArchetypeIds] = useState(new Set());
  const [services,        setServices]        = useState([]);
  const [sharedFromOthers, setSharedFromOthers] = useState([]);
  const [step3Loading,    setStep3Loading]    = useState(false);
  const [addingCustom,    setAddingCustom]    = useState(false);
  const [newName,         setNewName]         = useState('');
  const [newDesc,         setNewDesc]         = useState('');
  const [newShared,       setNewShared]       = useState(false);
  const [saving,          setSaving]          = useState(false);
  const [addingName,      setAddingName]      = useState(null);
  const [adoptingId,      setAdoptingId]      = useState(null);
  const [editingId,       setEditingId]       = useState(null);
  const [editDraft,       setEditDraft]       = useState({});
  const [deletingId,      setDeletingId]      = useState(null);
  const [error,           setError]           = useState('');

  useEffect(() => {
    // Load the department's name for the headings. A failure (e.g. an unknown id)
    // replaces the whole wizard with the error.
    getDepartment(deptId)
      .then(dept => setDeptName(dept.name))
      .catch(err => setLoadError(err.response?.data?.error || 'Department not found.'));
  }, [deptId]);

  // Load existing services + shared services from other depts when entering step 3
  useEffect(() => {
    // Re-runs each time the user enters the Services step (including after going
    // Back and Next again), so the list is fresh. A load failure is swallowed: the
    // list then just looks empty.
    if (step !== STEP_SERVICES || !deptId) return;
    setStep3Loading(true);
    Promise.all([
      getBusinessServices({ for_dept: deptId }),
      getSharedServices({ for_dept: deptId }),
    ])
      .then(([existing, shared]) => {
        setServices(existing);
        setSharedFromOthers(shared.filter(s => !s.already_adopted));
      })
      .catch(() => {})
      .finally(() => setStep3Loading(false));
  }, [step, deptId]);

  // The picked templates, in catalogue order, and the names already in the list.
  // An example (or shared service) counts as added if a service of the SAME NAME
  // exists, so it cannot be added twice.
  const selectedArchetypes = ARCHETYPES.filter(a => archetypeIds.has(a.id));
  const addedNames         = new Set(services.map(s => s.name));

  // Create one service owned by this department and add it to the list. Returns
  // true on success so the custom form knows to clear itself; on failure the
  // API's message is shown.
  async function doAddService({ name, description, is_shared }) {
    setSaving(true);
    setError('');
    try {
      const body = { name, description: description || null, is_shared: !!is_shared };
      body.department_id = deptId;
      const svc = await createBusinessService(body);
      setServices(s => [...s, svc]);
      return true;
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create service');
      return false;
    } finally {
      setSaving(false);
    }
  }

  // Add a template example as-is (not shared).
  async function handleAddExample(example) {
    setAddingName(example.name);
    await doAddService({ name: example.name, description: example.description, is_shared: false });
    setAddingName(null);
  }

  // Adopt another department's shared service: it joins this department's list
  // (marked adopted) and leaves the "From your organisation" list.
  async function handleAdopt(svc) {
    setAdoptingId(svc.id);
    setError('');
    try {
      await adoptService(svc.id, deptId);
      setServices(s => [...s, { ...svc, adopted: true, is_shared: true }]);
      setSharedFromOthers(prev => prev.filter(s => s.id !== svc.id));
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to adopt service');
    } finally {
      setAdoptingId(null);
    }
  }

  // Open the inline edit form for one of this department's own services.
  function startEdit(svc) {
    setEditingId(svc.id);
    setEditDraft({ name: svc.name, description: svc.description || '', is_shared: svc.is_shared || false });
    setError('');
  }

  // Save the edit and merge the API's updated row into the list.
  async function handleSaveEdit(id) {
    if (!editDraft.name?.trim()) return;
    setSaving(true);
    setError('');
    try {
      const updated = await updateBusinessService(id, {
        name:        editDraft.name.trim(),
        description: editDraft.description.trim() || null,
        is_shared:   editDraft.is_shared,
      });
      setServices(s => s.map(svc => svc.id === id ? { ...svc, ...updated } : svc));
      setEditingId(null);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save changes');
    } finally {
      setSaving(false);
    }
  }

  // Remove a service from the list. This deletes the service itself (DELETE
  // /services/:id), with no confirmation; for an ADOPTED service that is the
  // other department's service, not just the adoption.
  async function handleDelete(id) {
    setDeletingId(id);
    setError('');
    try {
      await deleteBusinessService(id);
      setServices(s => s.filter(svc => svc.id !== id));
      if (editingId === id) setEditingId(null);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to remove service');
    } finally {
      setDeletingId(null);
    }
  }

  // The "Add your own service" form: create, then clear and close the form.
  async function handleAddCustom(e) {
    e.preventDefault();
    if (!newName.trim()) return;
    const ok = await doAddService({ name: newName.trim(), description: newDesc.trim(), is_shared: newShared });
    if (ok) {
      setNewName('');
      setNewDesc('');
      setNewShared(false);
      setAddingCustom(false);
    }
  }

  // Gate the whole wizard up front: department setup needs departments.write.
  // Show a clear warning on entry rather than letting the user fill it in and
  // hit a 403 on save.
  if (!hasCapability('departments.write')) {
    return <CapabilityGate capability="departments.write" feature="set up departments" />;
  }

  if (loadError) {
    return <Shell><div className={styles.page}><BackButton /><p className={styles.error}>{loadError}</p></div></Shell>;
  }

  // ── Step 2: archetype ──────────────────────────────────────────────────────

  if (step === STEP_TYPE) {
    return (
      <Shell>
        <div className={styles.page}>
          <StepIndicator step={1} />
          <div className={styles.stepContent}>
            <div className={styles.stepHeading}>
              <h1>Would you like to use a service template? <HelpDot k="dept_wizard.template" placement="bottom" /></h1>
              <p>
                Select a template to see example services for <em>{deptName}</em> as inspiration.
                This is optional — skip straight through if you'd prefer to add your own services from scratch.
              </p>
            </div>

            <div className={styles.archetypeGrid}>
              {ARCHETYPES.map(a => {
                const active = archetypeIds.has(a.id);
                return (
                  <button
                    key={a.id}
                    className={active ? `${styles.archetypeCard} ${styles.archetypeCardActive}` : styles.archetypeCard}
                    onClick={() => setArchetypeIds(prev => {
                      const next = new Set(prev);
                      active ? next.delete(a.id) : next.add(a.id);
                      return next;
                    })}
                  >
                    <span className={styles.archetypeName}>
                      {active && <span style={{ color: 'var(--amber)', marginRight: 6 }}>✓</span>}
                      {a.label}
                    </span>
                    <span className={styles.archetypeDesc}>{a.description}</span>
                  </button>
                );
              })}
            </div>

            <div className={styles.stepActions}>
              <button className={styles.btnSecondary} onClick={() => navigate(`/departments/${deptId}`)}>← Back to department</button>
              <button
                className={styles.btnPrimary}
                onClick={() => {
                  // Remembers the picked templates per department in this browser. Nothing
                  // reads this key back at present.
                  localStorage.setItem(`dept_archetypes_${deptId}`, JSON.stringify([...archetypeIds]));
                  setStep(STEP_SERVICES);
                }}
              >
                {archetypeIds.size === 0 ? 'Skip — add services →' : 'Next — add services →'}
              </button>
            </div>
          </div>
        </div>
      </Shell>
    );
  }

  // ── Step 3: running services list ──────────────────────────────────────────

  if (step === STEP_SERVICES) {
    return (
      <Shell>
        <div className={styles.page}>
          <StepIndicator step={2} />
          <div className={styles.servicesStep}>

            {/* Left: examples panel */}
            <aside className={styles.examplesPanel}>
              <div className={styles.examplesPanelHeader}>
                <span className={styles.examplesPanelTitle}>Examples <HelpDot k="dept_wizard.examples" placement="bottom" /></span>
                <span className={styles.examplesPanelSub}>
                  {selectedArchetypes.map(a => a.label).join(', ')}
                </span>
              </div>
              <div className={styles.examplesList}>

                {sharedFromOthers.length > 0 && (
                  <>
                    <div className={styles.examplesSectionLabel}>From your organisation <HelpDot k="dept_wizard.from_org" placement="bottom" /></div>
                    {sharedFromOthers.map(svc => {
                      const adopted  = addedNames.has(svc.name);
                      const loading  = adoptingId === svc.id;
                      return (
                        <div key={svc.id} className={adopted ? `${styles.exampleCard} ${styles.exampleCardAdded}` : styles.exampleCard}>
                          <div className={styles.exampleName}>{svc.name}</div>
                          <div className={styles.exampleMeta}>{svc.owner_department_name}</div>
                          {svc.description && <div className={styles.exampleDesc}>{svc.description}</div>}
                          <button
                            className={adopted ? styles.addExampleBtnDone : styles.addExampleBtn}
                            disabled={adopted || saving || loading}
                            onClick={() => handleAdopt(svc)}
                          >
                            {loading ? '…' : adopted ? '✓ Adopted' : 'Adopt'}
                          </button>
                        </div>
                      );
                    })}
                  </>
                )}

                {selectedArchetypes.map(archetype => (
                  <div key={archetype.id}>
                    <div className={styles.examplesSectionLabel}>Examples — {archetype.label} <HelpDot k="dept_wizard.template_examples" placement="bottom" /></div>
                    {archetype.examples.map(ex => {
                      const added   = addedNames.has(ex.name);
                      const loading = addingName === ex.name;
                      return (
                        <div key={ex.name} className={added ? `${styles.exampleCard} ${styles.exampleCardAdded}` : styles.exampleCard}>
                          <div className={styles.exampleName}>{ex.name}</div>
                          <div className={styles.exampleDesc}>{ex.description}</div>
                          <button
                            className={added ? styles.addExampleBtnDone : styles.addExampleBtn}
                            disabled={added || saving}
                            onClick={() => handleAddExample(ex)}
                          >
                            {loading ? '…' : added ? '✓ Added' : '+ Add'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ))}

              </div>
            </aside>

            {/* Right: services list */}
            <div className={styles.servicesMain}>
              <div className={styles.servicesMainHeader}>
                <div>
                  <h1 className={styles.servicesTitle}>{deptName} <HelpDot k="dept_wizard.services" placement="bottom" /></h1>
                  <p className={styles.servicesSubtitle}>
                    {services.length === 0
                      ? 'No services yet — add from the examples or create your own.'
                      : `${services.length} service${services.length !== 1 ? 's' : ''} added`}
                  </p>
                </div>
              </div>

              {error && <p className={styles.error}>{error}</p>}

              {step3Loading && <p className={styles.loadingInline}>Loading services…</p>}

              <div className={styles.servicesList}>
                {services.map(svc => {
                  const isEditing  = editingId === svc.id;
                  const isDeleting = deletingId === svc.id;
                  return isEditing ? (
                    <div key={svc.id} className={styles.serviceItemEditing}>
                      <input
                        className={styles.editInput}
                        value={editDraft.name}
                        onChange={e => setEditDraft(d => ({ ...d, name: e.target.value }))}
                        placeholder="Service name"
                        autoFocus
                      />
                      <textarea
                        className={styles.editTextarea}
                        value={editDraft.description}
                        onChange={e => setEditDraft(d => ({ ...d, description: e.target.value }))}
                        placeholder="Description (optional)"
                        rows={2}
                      />
                      <label className={styles.sharedCheckLabel}>
                        <input
                          type="checkbox"
                          className={styles.sharedCheck}
                          checked={editDraft.is_shared}
                          onChange={e => setEditDraft(d => ({ ...d, is_shared: e.target.checked }))}
                        />
                        Shared with other departments
                      </label>
                      <div className={styles.editActions}>
                        <button className={styles.btnSecondary} onClick={() => setEditingId(null)}>Cancel</button>
                        <button
                          className={styles.btnPrimary}
                          disabled={!editDraft.name?.trim() || saving}
                          onClick={() => handleSaveEdit(svc.id)}
                        >
                          {saving ? 'Saving…' : 'Save'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div key={svc.id} className={styles.serviceItem}>
                      <div className={styles.serviceItemTop}>
                        <span className={styles.serviceItemName}>{svc.name}</span>
                        <div className={styles.serviceItemBadges}>
                          {svc.adopted && <span className={styles.adoptedBadge}>ADOPTED</span>}
                          {!svc.adopted && svc.is_shared && <span className={styles.sharedBadge}>SHARED</span>}
                        </div>
                        <div className={styles.serviceItemActions}>
                          {!svc.adopted && (
                            <button className={styles.editBtn} onClick={() => startEdit(svc)}>Edit</button>
                          )}
                          <button
                            className={styles.removeBtn}
                            disabled={isDeleting}
                            onClick={() => handleDelete(svc.id)}
                          >
                            {isDeleting ? '…' : 'Remove'}
                          </button>
                        </div>
                      </div>
                      {svc.description && (
                        <div className={styles.serviceItemDesc}>{svc.description}</div>
                      )}
                    </div>
                  );
                })}

                {addingCustom ? (
                  <form className={styles.addCustomForm} onSubmit={handleAddCustom}>
                    <input
                      className={styles.addCustomInput}
                      value={newName}
                      onChange={e => setNewName(e.target.value)}
                      placeholder="Service name"
                      autoFocus
                    />
                    <textarea
                      className={styles.addCustomTextarea}
                      value={newDesc}
                      onChange={e => setNewDesc(e.target.value)}
                      placeholder="Description (optional)"
                      rows={2}
                    />
                    <label className={styles.sharedCheckLabel}>
                      <input
                        type="checkbox"
                        checked={newShared}
                        onChange={e => setNewShared(e.target.checked)}
                        className={styles.sharedCheck}
                      />
                      Shared with other departments
                    </label>
                    <div className={styles.addCustomActions}>
                      <button
                        type="button"
                        className={styles.btnSecondary}
                        onClick={() => { setAddingCustom(false); setError(''); setNewName(''); setNewDesc(''); setNewShared(false); }}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className={styles.btnPrimary}
                        disabled={!newName.trim() || saving}
                      >
                        {saving ? 'Adding…' : 'Add Service'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <button className={styles.addCustomBtn} onClick={() => setAddingCustom(true)}>
                    + Add your own service
                  </button>
                )}
              </div>

              <div className={styles.stepActions}>
                <button className={styles.btnSecondary} onClick={() => setStep(STEP_TYPE)}>← Back</button>
                <button
                  className={styles.btnPrimary}
                  disabled={services.length === 0}
                  onClick={() => setStep(STEP_DONE)}
                >
                  Finish — {services.length} service{services.length !== 1 ? 's' : ''} created →
                </button>
              </div>
            </div>
          </div>
        </div>
      </Shell>
    );
  }

  // ── Step 4: done ───────────────────────────────────────────────────────────

  return (
    <Shell>
      <div className={styles.page}>
        <div className={styles.doneScreen}>
          <div className={styles.doneCheck}>✓</div>
          <h1 className={styles.doneTitle}>{deptName} set up <HelpDot k="dept_wizard.done" placement="bottom" /></h1>
          <p className={styles.doneSub}>
            {services.length} service{services.length !== 1 ? 's' : ''} catalogued
          </p>

          <ul className={styles.doneList}>
            {services.map(svc => (
              <li key={svc.id} className={styles.doneListItem}>
                <span className={styles.doneListName}>{svc.name}</span>
                {svc.is_shared && <span className={styles.sharedBadge}>SHARED</span>}
              </li>
            ))}
          </ul>

          <div className={styles.doneNext}>
            <p className={styles.doneNextLabel}>What's next? <HelpDot k="dept_wizard.whats_next" placement="bottom" /></p>
            <p className={styles.doneNextHint}>
              A service is not rated directly. Link each service to the systems that deliver it, and rate the
              information assets those systems hold against the impact tables &mdash; the service&rsquo;s impact follows.
            </p>
          </div>

          <div className={styles.doneActions}>
            <button className={styles.btnPrimary} onClick={() => navigate('/services')}>
              View services →
            </button>
            <button
              className={styles.btnSecondary}
              onClick={() => navigate(`/departments/${deptId}`)}
            >
              Back to {deptName}
            </button>
          </div>
        </div>
      </div>
    </Shell>
  );
}
