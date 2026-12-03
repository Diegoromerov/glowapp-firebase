jest.mock('../config/db', () => ({ pool: {}, systemPool: {} }));
jest.mock('../config/tenantRouting', () => ({ runAsSystem: jest.fn() }));
jest.mock('../services/firebaseAuthService', () => ({ deleteFirebaseUser: jest.fn() }));

const tenantRouting = require('../config/tenantRouting');
const { deleteFirebaseUser } = require('../services/firebaseAuthService');
const { procesarBorradosFirebasePendientes } = require('../jobs/firebaseAccountDeletion');

beforeEach(() => {
  jest.clearAllMocks();
  tenantRouting.runAsSystem.mockImplementation((_deps, fn) => fn({ query: jest.fn() }));
});

test('borra Firebase y retira el trabajo pendiente después del éxito', async () => {
  tenantRouting.runAsSystem
    .mockImplementationOnce((_deps, fn) => fn({ query: jest.fn().mockResolvedValue({ rows: [{ id: 3, firebase_uid: 'uid-qa' }] }) }))
    .mockImplementationOnce((_deps, fn) => fn({ query: jest.fn().mockResolvedValue({ rowCount: 1 }) }));
  deleteFirebaseUser.mockResolvedValue({ deleted: true });

  await expect(procesarBorradosFirebasePendientes()).resolves.toEqual({ scanned: 1, deleted: 1, deferred: 0 });
  expect(deleteFirebaseUser).toHaveBeenCalledWith('uid-qa');
  expect(tenantRouting.runAsSystem).toHaveBeenCalledTimes(2);
});

test('conserva y contabiliza el trabajo si Firebase falla para reintentar', async () => {
  const updateQuery = jest.fn().mockResolvedValue({ rowCount: 1 });
  tenantRouting.runAsSystem
    .mockImplementationOnce((_deps, fn) => fn({ query: jest.fn().mockResolvedValue({ rows: [{ id: 4, firebase_uid: 'uid-qa' }] }) }))
    .mockImplementationOnce((_deps, fn) => fn({ query: updateQuery }));
  deleteFirebaseUser.mockRejectedValue(new Error('unavailable'));

  await expect(procesarBorradosFirebasePendientes()).resolves.toEqual({ scanned: 1, deleted: 0, deferred: 1 });
  expect(updateQuery).toHaveBeenCalledWith(expect.stringMatching(/attempts = attempts \+ 1/), [4, 'firebase-auth-unavailable']);
});
