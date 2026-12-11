// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QualityQuestion, hasRating } from './QualityQuestion';

const obj = (id, effectiveness, supporting = false) => ({ control_id: id, title: id, effectiveness, effectiveness_supporting: supporting, high_risks_leaning: 0 });
const objectives = [obj('A', 1), obj('B', 2), obj('C', 3), obj('D', null), obj('E', null, true)];

describe('one filter per rating', () => {
  it('matches each level on its own, never a band of two', () => {
    expect(objectives.filter((o) => hasRating(o, '1')).map((o) => o.title)).toEqual(['A']);
    expect(objectives.filter((o) => hasRating(o, '2')).map((o) => o.title)).toEqual(['B']);
    expect(objectives.filter((o) => hasRating(o, '5'))).toEqual([]);
    expect(objectives.filter((o) => hasRating(o, 'not_rated')).map((o) => o.title)).toEqual(['D']);
    expect(objectives.filter((o) => hasRating(o, 'supporting')).map((o) => o.title)).toEqual(['E']);
  });

  it('lists only the objectives at the chosen level', () => {
    render(<MemoryRouter><QualityQuestion data={{ objectives, owners: [] }} by="objective" rating="3" /></MemoryRouter>);
    expect(screen.getByText('C')).toBeInTheDocument();
    expect(screen.queryByText('A')).toBeNull();
  });

  it('shows each rating as its chip, never as a weak or strong band', () => {
    render(<MemoryRouter><QualityQuestion data={{ objectives, owners: [] }} by="objective" rating="2" /></MemoryRouter>);
    expect(screen.getByText('Intermediate (2)')).toBeInTheDocument();
    expect(screen.queryByText(/Weak/)).toBeNull();
  });

  it('counts each owner\'s not rated, Minimal and Intermediate objectives under the chips', () => {
    render(<MemoryRouter><QualityQuestion data={{ objectives, owners: [{ owner_name: 'Sam', not_rated: 1, minimal: 2, intermediate: 3 }] }} by="owner" /></MemoryRouter>);
    expect(screen.getByText('Minimal (1)')).toBeInTheDocument();
    expect(screen.getByText('Intermediate (2)')).toBeInTheDocument();
    expect(screen.getByText('Sam')).toBeInTheDocument();
    expect(screen.queryByText(/Weak/)).toBeNull();
  });
});
