import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-glowapp-qa-rules';
const RULES_PATH = new URL('../../firestore-client-qa.rules', import.meta.url);
const USER_ID = 'qa-client';
const USER_EMAIL = 'qa-client@example.invalid';
let testEnv;

function profile(overrides = {}) {
  return {
    uid: USER_ID,
    email: USER_EMAIL,
    displayName: 'Cliente QA',
    role: 'client',
    phone: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function dbFor(uid = USER_ID, email = USER_EMAIL, emailVerified = true) {
  return testEnv.authenticatedContext(uid, {
    email,
    email_verified: emailVerified,
  }).firestore();
}

async function seedProfile() {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'users', USER_ID), {
      uid: USER_ID,
      email: USER_EMAIL,
      displayName: 'Cliente QA',
      role: 'client',
      phone: '',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
  });
}

before(async () => {
  const rules = await readFile(RULES_PATH, 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host: '127.0.0.1', port: 8080, rules },
  });
});

beforeEach(async () => testEnv.clearFirestore());
after(async () => testEnv?.cleanup());

test('QA profile: owner creates with exact schema and reads only own document', async () => {
  const ownerDb = dbFor();
  const ownerProfile = doc(ownerDb, 'users', USER_ID);
  const anonymousDb = testEnv.unauthenticatedContext().firestore();
  const otherDb = dbFor('another-user', USER_EMAIL);
  const unverifiedDb = dbFor(USER_ID, USER_EMAIL, false);

  await assertFails(getDoc(doc(anonymousDb, 'users', USER_ID)));
  await assertFails(setDoc(doc(anonymousDb, 'users', USER_ID), profile()));
  await assertFails(getDoc(doc(unverifiedDb, 'users', USER_ID)));
  await assertFails(setDoc(doc(unverifiedDb, 'users', USER_ID), profile()));
  await assertSucceeds(setDoc(ownerProfile, profile()));
  await assertSucceeds(getDoc(ownerProfile));
  await assertFails(getDoc(doc(otherDb, 'users', USER_ID)));
  await assertFails(getDocs(collection(ownerDb, 'users')));
  await assertFails(deleteDoc(ownerProfile));
});

test('QA profile: rejects mismatched UID/email, non-client role, and extra fields on create', async () => {
  const ownerDb = dbFor();
  await assertFails(setDoc(doc(ownerDb, 'users', USER_ID), profile({ uid: 'another-user' })));
  await assertFails(setDoc(doc(ownerDb, 'users', USER_ID), profile({ email: 'different@example.invalid' })));
  await assertFails(setDoc(doc(ownerDb, 'users', USER_ID), profile({ role: 'admin' })));
  await assertFails(setDoc(doc(ownerDb, 'users', USER_ID), profile({ isAdmin: true })));
  await assertFails(setDoc(doc(ownerDb, 'users', 'another-user'), profile()));
});

test('QA profile: requires the complete schema, valid field types, and bounded values', async () => {
  const ownerDb = dbFor();
  const ownerProfile = doc(ownerDb, 'users', USER_ID);
  const { phone: _phone, ...profileWithoutPhone } = profile();

  await assertFails(setDoc(ownerProfile, profileWithoutPhone));
  await assertFails(setDoc(ownerProfile, profile({ displayName: '' })));
  await assertFails(setDoc(ownerProfile, profile({ displayName: 42 })));
  await assertFails(setDoc(ownerProfile, profile({ displayName: 'x'.repeat(81) })));
  await assertFails(setDoc(ownerProfile, profile({ phone: '1'.repeat(31) })));

  const oversizedUid = 'u'.repeat(129);
  const oversizedUidDb = dbFor(oversizedUid);
  await assertFails(setDoc(
    doc(oversizedUidDb, 'users', oversizedUid),
    profile({ uid: oversizedUid }),
  ));

  const oversizedEmail = `${'e'.repeat(245)}@example.test`;
  const oversizedEmailDb = dbFor(USER_ID, oversizedEmail);
  await assertFails(setDoc(
    doc(oversizedEmailDb, 'users', USER_ID),
    profile({ email: oversizedEmail }),
  ));
});

test('QA profile: create and update timestamps must be server timestamps', async () => {
  const ownerDb = dbFor();
  const ownerProfile = doc(ownerDb, 'users', USER_ID);
  const forgedTimestamp = Timestamp.fromMillis(0);

  await assertFails(setDoc(ownerProfile, profile({ createdAt: forgedTimestamp })));
  await assertFails(setDoc(ownerProfile, profile({ updatedAt: forgedTimestamp })));

  await seedProfile();
  await assertFails(updateDoc(ownerProfile, {
    displayName: 'Marca de tiempo falsificada',
    updatedAt: forgedTimestamp,
  }));
});

test('QA profile: owner may update display name and phone with a server timestamp', async () => {
  await seedProfile();
  const ownerDb = dbFor();
  await assertSucceeds(updateDoc(doc(ownerDb, 'users', USER_ID), {
    displayName: 'Nombre actualizado',
    phone: '+573001112233',
    updatedAt: serverTimestamp(),
  }));
});

test('QA profile: update cannot alter identity, role, creation time, or add fields', async () => {
  await seedProfile();
  const ownerDb = dbFor();
  const ownerProfile = doc(ownerDb, 'users', USER_ID);
  await assertFails(updateDoc(ownerProfile, { uid: 'another-user', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ownerProfile, { email: 'new@example.invalid', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ownerProfile, { role: 'admin', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ownerProfile, { createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ownerProfile, { isAdmin: true, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ownerProfile, { displayName: 'No server timestamp' }));
  await assertFails(updateDoc(ownerProfile, {
    displayName: 'x'.repeat(81),
    updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(ownerProfile, {
    phone: '1'.repeat(31),
    updatedAt: serverTimestamp(),
  }));
});

test('QA rules: all business and undeclared collections remain denied by default', async () => {
  const ownerDb = dbFor();
  for (const collectionName of [
    'bookings', 'services', 'providers', 'products', 'reviews', 'wallets',
    'transactions', 'conversations', 'notifications', 'disputes', 'attacker_data',
  ]) {
    const target = doc(ownerDb, collectionName, 'probe');
    await assertFails(getDoc(target), `${collectionName}: read`);
    await assertFails(setDoc(target, { ownerId: USER_ID }), `${collectionName}: write`);
  }
});
