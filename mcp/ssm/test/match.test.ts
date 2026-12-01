import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareNames, normalizeName, samePerson } from '../src/match.js';

const T = 0.85;

/** Same entity, written the way applicants and marketplaces actually write it. Must be exact. */
const SAME: Array<[string, string]> = [
  ['Keystone Digital Sdn. Bhd.', 'KEYSTONE DIGITAL SDN. BHD.'],
  ['Keystone Digital Sdn Bhd', 'KEYSTONE DIGITAL SDN. BHD.'],
  ['Keystone Digital Sendirian Berhad', 'KEYSTONE DIGITAL SDN. BHD.'],
  ['keystone digital s/b', 'KEYSTONE DIGITAL SDN. BHD.'],
  ['Keystone  Digital SDN.BHD.', 'KEYSTONE DIGITAL SDN. BHD.'],
  ['Tan & Sons Trading Sdn Bhd', 'TAN AND SONS TRADING SDN. BHD.'],
  ['Tan and Sons Trdg Sdn Bhd', 'TAN & SONS TRADING SDN. BHD.'],
  ['Maju Jaya Enterprise', 'MAJU JAYA ENTERPRISE'],
  ['Maju Jaya Ent.', 'MAJU JAYA ENTERPRISE'],
  ['Maju Jaya Enterprises', 'MAJU JAYA ENTERPRISE'],
  ['Sinar Harapan (M) Sdn Bhd', 'SINAR HARAPAN (MALAYSIA) SDN. BHD.'],
  ['Sinar Harapan Msia Sdn Bhd', 'SINAR HARAPAN (MALAYSIA) SDN. BHD.'],
  ['Kedai Runcit Ah Seng', 'KEDAI RUNCIT AH SENG'],
  ['Café Bonjour Sdn Bhd', 'CAFE BONJOUR SDN. BHD.'],
  ['ABC Technologies Sdn Bhd', 'ABC TECHNOLOGY SDN. BHD.'],
  ['Green Leaf Intl Sdn Bhd', 'GREEN LEAF INTERNATIONAL SDN. BHD.'],
  ['Sunrise Advisory PLT', 'SUNRISE ADVISORY PLT'],
  ['Sunrise Advisory Perkongsian Liabiliti Terhad', 'SUNRISE ADVISORY PLT'],
  ['Mega Holdings Berhad', 'MEGA HOLDINGS BHD.'],
  ["Mama's Kitchen Enterprise", 'MAMAS KITCHEN ENTERPRISE'],
];

/** Typos and abbreviations a human should look at. Must never be exact; ideally near. */
const NEAR: Array<[string, string]> = [
  ['Keystone Digtal Sdn Bhd', 'KEYSTONE DIGITAL SDN. BHD.'],
  ['Keystone Digital Solutions Sdn Bhd', 'KEYSTONE DIGITAL SDN. BHD.'],
  ['Maju Jaya Enterprize', 'MAJU JAYA ENTERPRISE'],
  ['Sinar Harapan Sdn Bhd', 'SINAR HARAPAN (MALAYSIA) SDN. BHD.'],
  ['Tan Sons Trading Sdn Bhd', 'TAN & SONS TRADING SDN. BHD.'],
];

/** Different entities, including look-alikes used to impersonate. Must never be exact. */
const DIFFERENT: Array<[string, string]> = [
  ['Keystone Digital Bhd', 'KEYSTONE DIGITAL SDN. BHD.'],
  ['Keystone Digital Enterprise', 'KEYSTONE DIGITAL SDN. BHD.'],
  ['Keystone Insights Sdn Bhd', 'KEYSTONE DIGITAL SDN. BHD.'],
  ['Keystone Digital 2 Sdn Bhd', 'KEYSTONE DIGITAL SDN. BHD.'],
  ['Maju Jaya Trading', 'MAJU JAYA ENTERPRISE'],
  ['Maju Jaya Sdn Bhd', 'MAJU JAYA ENTERPRISE'],
  ['Tan & Daughters Trading Sdn Bhd', 'TAN & SONS TRADING SDN. BHD.'],
  ['Sinar Harapan (Singapore) Pte Ltd', 'SINAR HARAPAN (MALAYSIA) SDN. BHD.'],
  ['Apple Malaysia Sdn Bhd', 'APPLE TREE KINDERGARTEN SDN. BHD.'],
  ['Shopee Mall Official Store', 'SHOPEE MOBILE MALAYSIA SDN. BHD.'],
  ['Petronas Dagangan Bhd', 'PETRONAS CHEMICALS GROUP BHD.'],
  ['Kedai Runcit Ah Seng', 'KEDAI RUNCIT AH SOON'],
  ['Mega Holdings Sdn Bhd', 'MEGA HOLDINGS BHD.'],
  ['Totally Unrelated Ventures', 'KEYSTONE DIGITAL SDN. BHD.'],
];

test('normalisation', () => {
  assert.equal(normalizeName('Keystone Digital Sdn. Bhd.'), 'KEYSTONE DIGITAL SDN BHD');
  assert.equal(normalizeName('Tan & Sons S/B'), 'TAN AND SONS SDN BHD');
});

test('accuracy on the labelled set: no false approvals, all true variants approved', () => {
  const sameExact = SAME.filter(([a, b]) => compareNames(a, b, T).verdict === 'exact');
  const nearExact = NEAR.filter(([a, b]) => compareNames(a, b, T).verdict === 'exact');
  const diffExact = DIFFERENT.filter(([a, b]) => compareNames(a, b, T).verdict === 'exact');
  const nearToReview = NEAR.filter(([a, b]) => compareNames(a, b, T).verdict === 'near');

  const report = {
    true_variants_auto_approved: `${sameExact.length}/${SAME.length}`,
    near_misses_sent_to_review: `${nearToReview.length}/${NEAR.length}`,
    false_approvals: nearExact.length + diffExact.length,
  };
  console.log('name-matching accuracy', report);

  assert.deepEqual(SAME.filter((p) => !sameExact.includes(p)), [], 'every true variant must normalise to the registered name');
  assert.deepEqual([...nearExact, ...diffExact], [], 'no near miss or different entity may be approved');
  assert.equal(nearToReview.length, NEAR.length, 'near misses should go to review, not be rejected outright');
});

test('a different legal form is flagged', () => {
  const c = compareNames('Keystone Digital Bhd', 'KEYSTONE DIGITAL SDN. BHD.', T);
  assert.notEqual(c.verdict, 'exact');
  assert.equal(c.legalFormDiffers, true);
});

test('person names ignore order, honorifics and bin/binti/a/l', () => {
  assert.ok(samePerson('Lim Chi Loon', 'LIM CHI LOON'));
  assert.ok(samePerson('Chi Loon Lim', 'LIM CHI LOON'));
  assert.ok(samePerson('Ahmad bin Ismail', 'AHMAD B. ISMAIL'));
  assert.ok(samePerson('Dato Seri Ahmad Ismail', 'AHMAD BIN ISMAIL'));
  assert.ok(samePerson('Raguraman a/l Gurusamy', 'RAGURAMAN A/L GURUSAMY'));
  assert.ok(samePerson('Tan Ah Kow', 'TAN AH KOW'));
  assert.ok(!samePerson('Tan Ah Kow', 'AH KOW'));
  assert.ok(!samePerson('Lim Chi Loon', 'LIM CHI LUN'));
  assert.ok(!samePerson('', 'LIM CHI LOON'));
});
