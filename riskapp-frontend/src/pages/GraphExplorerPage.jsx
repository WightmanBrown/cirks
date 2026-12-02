// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
// pages/GraphExplorerPage.jsx — walk the knowledge graph outward from one record.
//
// URL: /knowledge/graph/:type/:id, where :type is the kind of node the walk
// starts from (service, asset, system, … — the keys of DETAIL_PATH in
// utils/graphNodeStyle.js) and :id is that record's id. Reached from the
// knowledge lookup page.
//
// Who can see it: App.jsx gates the route on the knowledge.query capability
// (by default every role except the SIRO and the meeting secretary); anyone else
// is silently sent to their role's home page. The page is read only. The API
// (GET /knowledge/graph/:type/:id) checks the capability again and is the real
// authority.
//
// All the work is in WalkableGraph, which calls getGraphNeighbors(type, id)
// for the starting node and again for each node the user expands, and draws
// the result with Cytoscape. This page only supplies the frame: Shell, a Back
// button, the title and the instructions.
import { useParams } from 'react-router-dom';
import { Shell } from '../components/Shell';
import { BackButton } from '../components/BackButton';
import { WalkableGraph } from '../components/WalkableGraph';
import { EntityKind } from '../components/EntityKind';
import { HelpDot } from '../components/HelpDot';

// The page itself: reads the starting node from the address and hands it to
// WalkableGraph. The graph box takes the window's height less 150px (room for
// the Shell's top bar and padding), and flex: 1 gives it all of that below the
// heading, so the graph can be panned and zoomed without the page scrolling.
export function GraphExplorerPage() {
  // Both come straight from the address and are passed on unchecked; an
  // unknown type or id shows as an error inside WalkableGraph.
  const { type, id } = useParams();

  return (
    <Shell>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', height: 'calc(100vh - 150px)' }}>
        <div>
          <BackButton />
          <h1 style={{ margin: '0.25rem 0 0' }}>
            Graph explorer<EntityKind kind="knowledge" /> <HelpDot k="graph_explorer.title" placement="bottom" />
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '13px', margin: '4px 0 0' }}>
            Click a node to see its details and walk one hop further. Dashed nodes can still be expanded.
          </p>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>
          <WalkableGraph rootType={type} rootId={id} />
        </div>
      </div>
    </Shell>
  );
}
