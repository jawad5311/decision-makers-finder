import test from 'node:test';
import assert from 'node:assert/strict';
import { filterDesignations } from '../orchestrator/filter-designations.mjs';

test('Success Moves example keeps only the two titleless people for review', () => {
  const input = { confirmed: [], unconfirmed: [
    { person: 'Paul Leppard', relevantTitle: 'Managing Partner', relevancy: 'Decision Maker' },
    { person: 'Arvinder (Dikan) Munde', relevantTitle: 'Network Development Manager' },
    { person: 'Tracy McMillan', relevantTitle: 'Title unavailable' },
    { person: 'William Donaldson', relevantTitle: 'Title unavailable' }
  ] };
  const output = filterDesignations(input);
  assert.deepEqual(output.unconfirmed.map(c => c.person), ['Tracy McMillan', 'William Donaldson']);
  assert.deepEqual(output.disqualified.map(c => c.verification), ['Disqualified', 'Disqualified']);
  assert.deepEqual(filterDesignations(output), output);
});

test('all eight target tiers survive without promoting an unresolved profile', () => {
  const titles = ['C.M.O.', 'Chief Marketing & Communications Officer', 'VP of Marketing',
    'Head of Marketing Communications', 'Director of Marketing', 'Content Marketing Manager',
    'Co-Founder', 'CEO', 'Digital Marketing Mgr.', 'Vice President of Marketing', 'President'];
  const unconfirmed = titles.map(relevantTitle => ({ relevantTitle }));
  assert.deepEqual(filterDesignations({ confirmed: [], unconfirmed }).unconfirmed, unconfirmed);
});

test('reject partial matches and secondary roles while retaining unknowns and evidenced podcast ownership', () => {
  const output = filterDesignations({
    confirmed: [{ person: 'No title' }, { relevantTitle: 'COO' }],
    unconfirmed: [
      { relevantTitle: 'Title unavailable', role: 'Assistant to CEO' },
      { title: 'Vice President of Sales' }, { designation: 'Junior Marketing Manager' },
      { relevantTitle: 'Producer' }, { relevantTitle: 'Host' },
      { relevantTitle: 'Podcast Host', independentPodcastOwner: true, linkAnalysis: 'Owner of independent show' },
      { title: '—' }, { title: '' }
    ]
  });
  assert.equal(output.confirmed.length, 0);
  assert.equal(output.disqualified.length, 6);
  assert.deepEqual(output.unconfirmed.map(c => c.relevantTitle),
    ['Title unavailable', 'Podcast Host', 'Title unavailable', 'Title unavailable']);
});
