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

test('podcast hosts qualify at tier 7 without ownership, pending hosts stay unresolved', () => {
  const confirmed = ['Host', 'Co-host', 'Podcast Host', 'Podcast Co-Host'].map(relevantTitle =>
    ({ relevantTitle, relevancy: 'Relevant', linkAnalysis: 'Current host of the target show' }));
  const input = { confirmed, unconfirmed: [{ relevantTitle: 'Podcast Host' }] };
  const result = filterDesignations({ ...input, isPodcastChannel: true });
  assert.equal(result.confirmed.length, 4);
  assert.ok(result.confirmed.every(c => c.tier === 7 && c.relevancy === 'Decision Maker'));
  assert.deepEqual(result.unconfirmed, input.unconfirmed);
  assert.deepEqual(filterDesignations(result), result);
  assert.equal(filterDesignations({ ...input, isPodcastChannel: false }).disqualified.length, 5);
  assert.deepEqual(filterDesignations(input).confirmed.map(c => c.relevantTitle), ['Podcast Host', 'Podcast Co-Host']);
});

test('podcast status alone does not qualify guests or production staff', () => {
  const confirmed = ['Podcast Guest', 'Executive Producer', 'Creator', 'Former Host'].map(title => ({ title }));
  assert.equal(filterDesignations({ isPodcastChannel: true, confirmed, unconfirmed: [] }).disqualified.length, 4);
});
