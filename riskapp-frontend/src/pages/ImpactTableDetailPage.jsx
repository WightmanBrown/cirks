// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/ImpactTableDetailPage.jsx — one impact table on a page of its own.
//
// URL: /impact-tables/:id (the "Open details →" button on a row of the Impact
// Tables list leads here). App.jsx only requires a signed-in user; every role
// can read a table (GET /bil/impact-tables/:id, bil.read).
//
// Who can change it: the buttons are decided inside TableDetail. Editing the
// levels, publishing, unpublishing and deleting use the role sets below
// (canEdit, and canOrg for an organisation-wide table); "Make mandatory" and
// "Mark as reputational" ask hasCapability (bil.mandatory, bil.reputational).
// The API is the real authority — a button shown here can still be refused.
//
// Built from TableDetail (exported by ImpactTablesPage, which makes every API
// call: getImpactTable, publishImpactTable, unpublishImpactTable,
// deleteImpactTable, setImpactTableMandatory, setImpactTableReputational, and
// the level editor's saves), inside Shell with a BackButton. TableDetail's
// onChanged callback exists to refresh a list beside it; there is no list on
// this page, so it does nothing here — Back returns to a freshly loaded list.
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth }                from '../context/AuthContext';
import { Shell }                  from '../components/Shell';
import { BackButton }             from '../components/BackButton';
import { TableDetail }            from './ImpactTablesPage';
import styles                     from './ImpactTableDetailPage.module.css';

// The same role sets as ImpactTablesPage (kept in step by hand). CAN_EDIT: may
// create and change tables; CAN_ORG: may also change organisation-wide tables.
// They mirror the API's bil.write holders and its organisation-scope rule, but
// are fixed here, so an RBAC change on the admin page does not reach them.
const CAN_EDIT = new Set(['ciso', 'admin', 'risk_analyst', 'information_asset_manager']);
const CAN_ORG  = new Set(['ciso', 'siro', 'admin']);

// The page: reads the table id from the address, works out the active role's
// rights and renders TableDetail. Deleting the table returns to the list.
export function ImpactTableDetailPage() {
  const { id }   = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit  = CAN_EDIT.has(user?.role);
  const canOrg   = CAN_ORG.has(user?.role);

  return (
    <Shell>
      <div className={styles.page}>
        <BackButton />
        <TableDetail
          tableId={id}
          canEdit={canEdit}
          canOrg={canOrg}
          onChanged={() => {}}
          onDeleted={() => navigate('/impact-tables')}
        />
      </div>
    </Shell>
  );
}
