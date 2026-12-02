import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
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
  query,
  serverTimestamp,
  Timestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-glowapp-audit';
const RULES_PATH = new URL('../../firestore-client.rules', import.meta.url);
let testEnv;

before(async () => {
  const rules = await readFile(RULES_PATH, 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules,
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  await testEnv?.cleanup();
});

async function seed(dataByPath) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    for (const [path, data] of Object.entries(dataByPath)) {
      await setDoc(doc(db, path), data);
    }
  });
}

test('users: limita lectura y solo permite cambios de perfil propios', async () => {
  await seed({
    'users/alice': {
      uid: 'alice', email: 'alice@example.test', displayName: 'Alice', role: 'client',
      phone: '', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
    },
    'users/bob': {
      uid: 'bob', email: 'bob@example.test', displayName: 'Bob', role: 'client',
      phone: '', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
    },
  });

  const aliceDb = testEnv.authenticatedContext('alice', {
    email: 'alice@example.test', email_verified: true,
  }).firestore();
  const bobDb = testEnv.authenticatedContext('bob', {
    email: 'bob@example.test', email_verified: true,
  }).firestore();
  const adminDb = testEnv.authenticatedContext('operator', { admin: true }).firestore();
  const ownProfile = doc(aliceDb, 'users/alice');

  assert.equal((await assertSucceeds(getDoc(ownProfile))).data().email, 'alice@example.test');
  await assertFails(getDoc(doc(aliceDb, 'users/bob')));
  await assertFails(getDocs(collection(aliceDb, 'users')));
  await assertSucceeds(getDoc(doc(adminDb, 'users/bob')));
  await assertSucceeds(getDocs(collection(adminDb, 'users')));
  await assertSucceeds(updateDoc(ownProfile, {
    displayName: 'Alice actualizada', updatedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(aliceDb, 'users/new'), {
    uid: 'new', email: 'alice@example.test', displayName: 'New', role: 'admin', phone: '',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(aliceDb, 'users/bob'), { isAdmin: true }));
  await assertFails(updateDoc(ownProfile, { isAdmin: true, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ownProfile, { role: 'admin', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ownProfile, { roles: ['admin'], updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(ownProfile));
});

test('users: requiere correo verificado, esquema cliente y timestamps del servidor', async () => {
  const ownerDb = testEnv.authenticatedContext('alice', {
    email: 'alice@example.test', email_verified: true,
  }).firestore();
  const unverifiedDb = testEnv.authenticatedContext('alice', {
    email: 'alice@example.test', email_verified: false,
  }).firestore();
  const profile = {
    uid: 'alice', email: 'alice@example.test', displayName: 'Alice', role: 'client', phone: '',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  };

  await assertFails(setDoc(doc(ownerDb, 'users/alice'), { ...profile, role: 'admin' }));
  await assertFails(setDoc(doc(ownerDb, 'users/alice'), { ...profile, isAdmin: true }));
  await assertFails(setDoc(doc(ownerDb, 'users/alice'), { ...profile, email: 'other@example.test' }));
  await assertSucceeds(setDoc(doc(ownerDb, 'users/alice'), profile));
  await assertFails(getDoc(doc(unverifiedDb, 'users/alice')));
  await assertFails(setDoc(doc(unverifiedDb, 'users/unverified'), {
    ...profile, uid: 'unverified',
  }));
  await assertFails(setDoc(doc(ownerDb, 'users/bad-time'), {
    ...profile, uid: 'bad-time', createdAt: Timestamp.now(),
  }));
});

test('bookings: solo participantes/admin leen; nadie escribe mediante el SDK cliente', async () => {
  await seed({
    'bookings/owned': { clientId: 'alice', providerId: 'provider-1', status: 'PENDING' },
    'bookings/other': { clientId: 'bob', providerId: 'provider-2', status: 'PENDING' },
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const outsiderDb = testEnv.authenticatedContext('mallory').firestore();
  const adminDb = testEnv.authenticatedContext('operator', { admin: true }).firestore();

  await assertSucceeds(getDoc(doc(aliceDb, 'bookings/owned')));
  await assertFails(getDoc(doc(aliceDb, 'bookings/other')));
  await assertSucceeds(getDoc(doc(adminDb, 'bookings/other')));
  await assertFails(updateDoc(doc(aliceDb, 'bookings/owned'), { status: 'COMPLETED' }));
  await assertFails(deleteDoc(doc(adminDb, 'bookings/other')));
  await assertFails(getDocs(collection(outsiderDb, 'bookings')));
});

test('wallet y ledger: lectura propia permitida; creación y mutaciones quedan en servidor', async () => {
  await seed({
    'wallets/w-alice': { userId: 'alice', balance: 5000, payoutStatus: 'READY' },
    'transactions/t-alice': { userId: 'alice', amount: 5000, kind: 'CREDIT' },
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const aliceWallet = doc(aliceDb, 'wallets/w-alice');
  const aliceLedger = doc(aliceDb, 'transactions/t-alice');

  await assertSucceeds(getDoc(aliceWallet));
  await assertSucceeds(getDoc(aliceLedger));
  await assertFails(getDoc(doc(bobDb, 'wallets/w-alice')));
  await assertFails(getDoc(doc(bobDb, 'transactions/t-alice')));
  await assertSucceeds(getDocs(query(collection(aliceDb, 'wallets'), where('userId', '==', 'alice'))));
  await assertSucceeds(getDocs(query(collection(aliceDb, 'transactions'), where('userId', '==', 'alice'))));
  await assertFails(setDoc(doc(aliceDb, 'wallets/fake'), { userId: 'alice', balance: 999999 }));
  await assertFails(updateDoc(aliceWallet, { balance: 999999 }));
  await assertFails(updateDoc(aliceWallet, { payoutStatus: 'PAID' }));
  await assertFails(setDoc(doc(aliceDb, 'transactions/fake'), { userId: 'alice', amount: 999999, kind: 'CREDIT' }));
  await assertFails(deleteDoc(aliceLedger));
});

test('conversaciones y mensajes: participantes pueden leer sin alterar membresía ni mensajes', async () => {
  await seed({
    'conversations/c1': { participants: ['alice', 'bob'], createdBy: 'alice' },
    'conversations/c1/messages/m1': { senderId: 'alice', text: 'Hola' },
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const outsiderDb = testEnv.authenticatedContext('mallory').firestore();

  await assertSucceeds(getDoc(doc(aliceDb, 'conversations/c1')));
  await assertSucceeds(getDoc(doc(aliceDb, 'conversations/c1/messages/m1')));
  await assertFails(getDoc(doc(outsiderDb, 'conversations/c1')));
  await assertFails(getDoc(doc(outsiderDb, 'conversations/c1/messages/m1')));
  await assertFails(updateDoc(doc(aliceDb, 'conversations/c1'), { participants: ['alice', 'mallory'] }));
  await assertFails(setDoc(doc(aliceDb, 'conversations/c1/messages/m2'), { senderId: 'alice', text: 'Alteración directa' }));
});

test('las colecciones gestionadas por API/Admin SDK no admiten escritura cliente', async () => {
  const userDb = testEnv.authenticatedContext('alice').firestore();
  const adminDb = testEnv.authenticatedContext('operator', { admin: true }).firestore();
  const serverManaged = [
    ['services', { providerId: 'alice' }],
    ['providers', { userId: 'alice' }],
    ['products', { ownerId: 'alice' }],
    ['reviews', { clientId: 'alice' }],
    ['notifications', { userId: 'alice' }],
    ['ai_sessions', { userId: 'alice' }],
    ['ai_diagnostics', { userId: 'alice' }],
    ['academy_courses', { published: true }],
    ['disputes', { clientId: 'alice', providerId: 'provider-1' }],
    ['support_tickets', { userId: 'alice' }],
    ['analytics_events', { event: 'signup' }],
  ];

  await seed(Object.fromEntries(serverManaged.map(([collectionName, data]) => [
    `${collectionName}/seed-${collectionName}`,
    data,
  ])));

  for (const [collectionName] of serverManaged) {
    for (const [label, db] of [['user', userDb], ['admin', adminDb]]) {
      const existingDoc = doc(db, collectionName, `seed-${collectionName}`);
      await assertFails(setDoc(doc(db, collectionName, `new-${label}-${collectionName}`), { userId: 'alice', value: 'client-write' }), `${collectionName}: ${label} create`);
      await assertFails(updateDoc(existingDoc, { value: 'client-write' }), `${collectionName}: ${label} update`);
      await assertFails(deleteDoc(existingDoc), `${collectionName}: ${label} delete`);
    }
  }
});

test('colecciones de catálogo completas no son legibles desde el SDK cliente', async () => {
  await seed({
    'services/s1': { providerId: 'provider-1', name: 'Servicio' },
    'providers/p1': { name: 'Prestador', coordinates: { lat: 4.6, lng: -74.0 } },
    'products/p1': { ownerId: 'provider-1', name: 'Producto' },
    'reviews/r1': { clientId: 'alice', text: 'Opinión' },
    'academy_courses/c1': { published: true, title: 'Curso' },
  });

  const unauthenticatedDb = testEnv.unauthenticatedContext().firestore();
  const aliceDb = testEnv.authenticatedContext('alice').firestore();

  for (const path of ['services/s1', 'providers/p1', 'products/p1', 'reviews/r1', 'academy_courses/c1']) {
    await assertFails(getDoc(doc(unauthenticatedDb, path)), `${path}: anonymous read`);
    await assertFails(getDoc(doc(aliceDb, path)), `${path}: authenticated read`);
  }
});

test('notificaciones y datos de IA: solo el propietario puede leerlos', async () => {
  await seed({
    'notifications/n1': { userId: 'alice', title: 'Aviso' },
    'ai_sessions/s1': { userId: 'alice', prompt: 'dato privado' },
    'ai_diagnostics/d1': { userId: 'alice', details: 'dato privado' },
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const bobDb = testEnv.authenticatedContext('bob').firestore();
  const adminDb = testEnv.authenticatedContext('operator', { admin: true }).firestore();

  for (const [collectionName, id] of [['notifications', 'n1'], ['ai_sessions', 's1'], ['ai_diagnostics', 'd1']]) {
    await assertSucceeds(getDoc(doc(aliceDb, collectionName, id)), `${collectionName}: owner get`);
    await assertFails(getDoc(doc(bobDb, collectionName, id)), `${collectionName}: other user get`);
    await assertFails(getDoc(doc(adminDb, collectionName, id)), `${collectionName}: admin has no owner bypass`);
    await assertSucceeds(getDocs(query(collection(aliceDb, collectionName), where('userId', '==', 'alice'))));
  }

  await assertFails(getDocs(collection(aliceDb, 'notifications')));
});

test('disputes: participantes y admin leen; consultas por participante quedan limitadas', async () => {
  await seed({
    'disputes/d1': { clientId: 'alice', providerId: 'provider-1', status: 'OPEN' },
    'disputes/d2': { clientId: 'bob', providerId: 'provider-2', status: 'OPEN' },
  });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const providerDb = testEnv.authenticatedContext('provider-1').firestore();
  const outsiderDb = testEnv.authenticatedContext('mallory').firestore();
  const adminDb = testEnv.authenticatedContext('operator', { admin: true }).firestore();

  await assertSucceeds(getDoc(doc(aliceDb, 'disputes/d1')));
  await assertSucceeds(getDoc(doc(providerDb, 'disputes/d1')));
  await assertFails(getDoc(doc(outsiderDb, 'disputes/d1')));
  await assertSucceeds(getDoc(doc(adminDb, 'disputes/d2')));
  await assertSucceeds(getDocs(query(collection(aliceDb, 'disputes'), where('clientId', '==', 'alice'))));
  await assertSucceeds(getDocs(query(collection(providerDb, 'disputes'), where('providerId', '==', 'provider-1'))));
  await assertFails(getDocs(collection(aliceDb, 'disputes')));
});

test('soporte solo lee tickets con claim confiable; cliente no altera ni agrega miembros', async () => {
  await seed({ 'support_tickets/t1': { userId: 'alice', status: 'OPEN' } });

  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const otherDb = testEnv.authenticatedContext('bob').firestore();
  const supportDb = testEnv.authenticatedContext('support-agent', { roles: ['support'] }).firestore();

  await assertSucceeds(getDoc(doc(aliceDb, 'support_tickets/t1')));
  await assertSucceeds(getDoc(doc(supportDb, 'support_tickets/t1')));
  await assertFails(getDoc(doc(otherDb, 'support_tickets/t1')));
  await assertFails(updateDoc(doc(aliceDb, 'support_tickets/t1'), { userId: 'bob', status: 'CLOSED' }));
});

test('datos analytics: solo una identidad con claim admin puede leer; nadie escribe como cliente', async () => {
  await seed({ 'analytics_events/e1': { event: 'signup' } });

  const userDb = testEnv.authenticatedContext('alice').firestore();
  const adminDb = testEnv.authenticatedContext('operator', { admin: true }).firestore();

  await assertFails(getDoc(doc(userDb, 'analytics_events/e1')));
  assert.equal((await assertSucceeds(getDoc(doc(adminDb, 'analytics_events/e1')))).exists(), true);
  await assertFails(setDoc(doc(adminDb, 'analytics_events/e2'), { event: 'forged' }));
});

test('la regla catch-all deniega colecciones no declaradas', async () => {
  const aliceDb = testEnv.authenticatedContext('alice').firestore();
  const unknownDoc = doc(aliceDb, 'attacker_data/new');

  await assertFails(getDoc(unknownDoc));
  await assertFails(setDoc(unknownDoc, { value: 'unexpected' }));
});
