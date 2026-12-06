import { studioStorage } from '../editor/studio/recovery';
import type { ReactNode } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { createWorkSession } from '../editor/fill/workSession';
import { createApiClient, record, ApiError, type Role } from '../api/client';
import type { SaveOutcome } from '../api/useSaveFlow';
import {
  accountsApi,
  accountPath,
  type Account,
  type MyAccount,
  type VerifiedAccount,
} from '../api/accounts';
import { authMessages, caseActionMessages, caseMessages } from '../api/messages';

export interface SaveUnit {
  id: string;
  action: string;
  scope: 'admin' | 'business';
  kicker?: string | undefined;
  /** 미저장 이동 창의 제목, 본문, 덧붙는 문단, 도움말. 비우면 UnsavedDialog의 기본 문구입니다. */
  unsavedTitle?: string | undefined;
  continueLabel?: string | undefined;
  /** "저장하고 나가기" 대신 쓸 버튼 이름. 예: 인증번호 단계의 "인증하고 나가기"(ROOT8.7.2.4.13). */
  saveLabel?: string | undefined;
  unsavedMessage?: string | undefined;
  unsavedDetail?: string | undefined;
  unsavedHelp?: string | null | undefined;
  /** 결과 확인 창이 열린 채 저장이 끝나 창을 닫은 뒤, 화면의 결과(성공 제목이나 안내)로 초점을 옮깁니다. */
  focusResult?: (() => void) | undefined;
  dirty: boolean;
  phase: 'idle' | 'saving' | 'unknown';
  /** 영역 저장 직후 React 등록 값보다 먼저 최신 입력과 처리 상태를 확인합니다. */
  readInputState?: () => Pick<SaveUnit, 'dirty' | 'phase'>;
  canSave: boolean;
  save: () => Promise<SaveOutcome>;
  check: () => Promise<void>;
  leave: () => void;
  resume: () => void;
}
export interface WorkLeaveActions {
  cancel: () => void;
  discard: () => void;
  afterSave: () => void;
  closeThen: (run: () => void) => void;
}
type WorkLeaveDialog = (actions: WorkLeaveActions) => ReactNode;

interface AppSnapshot {
  account: ({ name: string; role: Role } & Partial<MyAccount>) | null;
  authReady: boolean;
  installed: boolean;
  loginNotice: string;
  recoveryNotice: MyAccount['recoveryNotice'];
  logoutRequested: boolean;
  mode: 'normal' | 'recovery' | 'update';
  minVersion: string;
  sessionReason: string;
  verificationRequested: boolean;
  /** 업무 중 SETUP_REQUIRED(verify_email)로 연 S-03 인증 창(API T8, F04 7절) */
  verificationDialog: boolean;
  /** 이번 로그인 중에 관리자 권한을 받아 이메일 인증이 생겼는지. S-03의 "권한을 받았습니다" 안내에 씁니다. */
  adminGranted: boolean;
  notice: string;
  revision: number;
}
/** 앱 인스턴스마다 하나. 민감값과 Query 캐시는 디스크에 쓰지 않습니다(FR-SE-02~05). */
export class AppRuntime {
  private snapshot: AppSnapshot = {
    account: null,
    authReady: false,
    installed: true,
    loginNotice: '',
    recoveryNotice: null,
    logoutRequested: false,
    mode: 'normal',
    minVersion: '',
    sessionReason: '',
    verificationRequested: false,
    verificationDialog: false,
    adminGranted: false,
    notice: '',
    revision: 0,
  };
  private listeners = new Set<() => void>();
  private units = new Map<string, SaveUnit>();
  private workLeaveDialog: WorkLeaveDialog | undefined;
  private workLeaveListeners = new Set<() => void>();
  private disposers = new Set<() => void>();
  private navigateTo:
    | ((
        path: string,
        force: string,
        replace: boolean,
        state?: Record<string, unknown>,
      ) => Promise<void>)
    | undefined;
  private logout: (() => void) | undefined;
  private path = '/';
  private generation = 0;
  private seenRecovery = false;
  private deferredVerificationPath: string | null = null;
  getGeneration = () => this.generation;
  // 지금 진행 중인 강제 이동의 표시. 그 이동에만 붙여 같은 때의 사용자 이동은 가드를 거치게 합니다.
  private forcing: string | undefined;
  // 안내를 띄운 화면. 사용자가 다른 화면으로 가면 안내를 지웁니다.
  private noticePath = '';
  readonly workSession = createWorkSession();
  readonly api;
  constructor(readonly queryClient: QueryClient) {
    this.api = createApiClient({
      getGeneration: () => this.generation,
      onRole: (role) => this.updateRole(role),
      onGlobalError: (error) => this.handleGlobalError(error),
    });
  }
  getSnapshot = (): AppSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private change(patch: Partial<AppSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch, revision: this.snapshot.revision + 1 };
    for (const listener of this.listeners) listener();
  }
  attachNavigation(
    path: string,
    navigate: (
      path: string,
      force: string,
      replace: boolean,
      state?: Record<string, unknown>,
    ) => Promise<void>,
  ) {
    this.path = path;
    this.workSession.keepForPath(path);
    if (this.deferredVerificationPath !== path) this.deferredVerificationPath = null;
    this.navigateTo = navigate;
    if (this.snapshot.notice && path !== this.noticePath) this.change({ notice: '' });
  }
  /** 전역 응답의 이동은 이력을 바꾸고(replace), 사용자가 고른 이동을 이어 갈 때는 replace: false를 줍니다. */
  async forceNavigate(
    path: string,
    { replace = true, state }: { replace?: boolean; state?: Record<string, unknown> } = {},
  ) {
    const force = crypto.randomUUID();
    this.forcing = force;
    try {
      await this.navigateTo?.(path, force, replace, state);
    } finally {
      if (this.forcing === force) this.forcing = undefined;
    }
  }
  /** 이동 가드가 부릅니다. 지금 진행 중인 강제 이동의 위치 상태일 때만 참입니다. */
  isForced(state: unknown): boolean {
    return this.forcing !== undefined && record(state)['force'] === this.forcing;
  }
  setAccount(account: NonNullable<AppSnapshot['account']>, onLogout: () => void) {
    studioStorage.clean();
    this.logout = onLogout;
    this.change({
      account,
      authReady: true,
      installed: true,
      sessionReason: '',
      notice: '',
      loginNotice: '',
      logoutRequested: false,
    });
  }
  finishBootstrap(installed: boolean) {
    this.change({ authReady: true, installed });
  }
  setupFinished() {
    this.change({ authReady: true, installed: true, loginNotice: authMessages.installed });
    void this.forceNavigate('/login');
  }
  acceptAccount(account: Account, navigate = true) {
    this.seenRecovery = false;
    this.deferredVerificationPath = null;
    if (account.setupStep !== 'verify_email') this.change({ adminGranted: false });
    this.setAccount({ ...account, name: account.loginName }, () => {
      // 일반 이동을 써서 미저장 이동 창을 먼저 거칩니다. /login 도착 뒤 A4를 보냅니다.
      this.change({ logoutRequested: true });
      void this.navigateTo?.('/login', '', false);
    });
    if (navigate) void this.forceNavigate(accountPath(account));
  }
  /** S-50 A16 응답은 이름만 갱신합니다. 로그인과 복구 안내 상태는 유지합니다. */
  renameAccount(account: Pick<Account, 'id' | 'baseName' | 'loginName'>) {
    const previous = this.snapshot.account;
    if (previous?.id !== account.id) return;
    this.change({
      account: {
        ...previous,
        baseName: account.baseName,
        loginName: account.loginName,
        name: account.loginName,
      },
    });
  }
  refreshAccount(account: MyAccount) {
    const previous = this.snapshot.account;
    if (!previous) return;
    this.updateRole(account.role);
    if (account.status === 'suspended') {
      this.handleGlobalError(
        new ApiError(401, 'SESSION_ENDED', '', { reason: 'account_suspended' }),
      );
      return;
    }
    const granted = account.setupStep === 'verify_email' && previous.setupStep === null;
    // 다른 창이나 S-03 화면에서 인증을 마쳤으면(A5가 verify_email에서 null로) 인증 대기와 막힌 저장을 풉니다.
    // 열린 인증 창도 닫습니다. 그대로 두면 다음 이동마다 S-03과 마이페이지 사이를 오갑니다(검토 R1).
    const verified = previous.setupStep === 'verify_email' && account.setupStep === null;
    if (granted && !['/first-password', '/recovery-email'].includes(this.path))
      this.deferredVerificationPath = this.path;
    if (account.setupStep !== 'verify_email') this.deferredVerificationPath = null;
    if (verified && (this.snapshot.verificationRequested || this.snapshot.verificationDialog)) {
      this.change({ verificationRequested: false, verificationDialog: false });
      for (const unit of this.units.values()) unit.resume();
    }
    this.change({
      ...(granted ? { adminGranted: true } : {}),
      ...(account.setupStep !== 'verify_email' ? { adminGranted: false } : {}),
      account: { ...account, name: account.loginName },
      ...(!this.seenRecovery && account.recoveryNotice
        ? { recoveryNotice: account.recoveryNotice }
        : {}),
    });
  }
  canStayBeforeVerification(path: string) {
    return this.deferredVerificationPath === path;
  }
  dismissRecovery() {
    this.seenRecovery = true;
    this.change({ recoveryNotice: null });
    // A23 실패는 알리지도 자동 재시도하지도 않습니다(F04 6절).
    void accountsApi(this.api)
      .seen()
      .catch(() => undefined);
  }
  requestLogout() {
    this.logout?.();
  }
  putUnit(unit: SaveUnit) {
    const old = this.units.get(unit.id);
    this.units.set(unit.id, unit);
    if (
      !old ||
      old.dirty !== unit.dirty ||
      old.phase !== unit.phase ||
      old.canSave !== unit.canSave
    )
      this.change({});
  }
  removeUnit(id: string) {
    if (this.units.delete(id)) this.change({});
  }
  setWorkLeaveDialog(dialog: WorkLeaveDialog | undefined) {
    if (this.workLeaveDialog === dialog) return;
    this.workLeaveDialog = dialog;
    for (const listener of this.workLeaveListeners) listener();
  }
  getWorkLeaveDialog = () => this.workLeaveDialog;
  subscribeWorkLeaveDialog = (listener: () => void) => {
    this.workLeaveListeners.add(listener);
    return () => {
      this.workLeaveListeners.delete(listener);
    };
  };
  getUnits(): SaveUnit[] {
    return [...this.units.values()];
  }
  /** 수정이 있거나 저장 결과를 기다리는 저장 단위가 있는지. 이동 가드의 판단 기준입니다. */
  hasPendingWork(excludeId?: string): boolean {
    return this.getUnits().some(
      (unit) => unit.id !== excludeId && (unit.dirty || unit.phase !== 'idle'),
    );
  }
  registerCleanup(cleanup: () => void): () => void {
    this.disposers.add(cleanup);
    return () => {
      this.disposers.delete(cleanup);
    };
  }
  /** 알림은 호출한 쪽이 한 번에 합니다. */
  private discard(scope?: SaveUnit['scope']) {
    for (const unit of this.getUnits())
      if (!scope || unit.scope === scope) {
        unit.leave();
        this.units.delete(unit.id);
      }
  }
  clearPrivateState() {
    this.generation++;
    this.discard();
    this.queryClient.clear();
    this.workSession.clear();
    studioStorage.clean();
    for (const dispose of this.disposers) dispose();
    this.deferredVerificationPath = null;
    this.seenRecovery = false;
    this.change({
      notice: '',
      recoveryNotice: null,
      logoutRequested: false,
      verificationDialog: false,
      adminGranted: false,
    });
  }
  private updateRole(role: Role) {
    const account = this.snapshot.account;
    if (!account || account.role === role) return;
    if (role === 'staff') this.revokeAdmin();
    else this.change({ account: { ...account, role } });
  }
  // F04 6절 U1: 관리자 화면은 S-10으로 보내고, S-21과 S-32는 화면 안에서 알립니다.
  private revokeAdmin() {
    const account = this.snapshot.account;
    const onAdmin = this.path.startsWith('/admin/');
    const onPatientDetail = /^\/patients\/[^/]+$/.test(this.path) && this.path !== '/patients/new';
    if (onAdmin) {
      this.discard('admin');
      this.noticePath = '/me';
    }
    const onCaseDetail = /^\/cases\/[^/]+\/[^/]+$/.test(this.path);
    if (onPatientDetail || onCaseDetail) this.noticePath = this.path;
    this.change({
      ...(account ? { account: { ...account, role: 'staff' as const } } : {}),
      ...(onAdmin ? { notice: '관리자 권한이 해제되었습니다.' } : {}),
      ...(onPatientDetail ? { notice: caseMessages.roleRevoked } : {}),
      ...(onCaseDetail ? { notice: caseActionMessages.roleRevoked } : {}),
    });
    if (onAdmin) void this.forceNavigate('/me');
  }
  handleGlobalError(error: ApiError) {
    switch (error.code) {
      case 'SESSION_ENDED':
        this.clearPrivateState();
        this.logout = undefined;
        this.change({
          account: null,
          authReady: true,
          mode: 'normal',
          verificationRequested: false,
          sessionReason:
            typeof error.details['reason'] === 'string' ? error.details['reason'] : 'unknown',
        });
        void this.forceNavigate('/login');
        break;
      case 'SETUP_REQUIRED':
        if (error.details['step'] === 'change_password') {
          this.clearPrivateState();
          this.change({
            verificationRequested: false,
            ...(this.snapshot.account
              ? { account: { ...this.snapshot.account, setupStep: 'change_password' } }
              : {}),
          });
          void this.forceNavigate('/first-password');
        } else {
          this.deferredVerificationPath = this.path;
          this.change({
            verificationRequested: true,
            // S-03 화면에서 받은 경우에는 창을 열지 않습니다. 이미 같은 내용이 열려 있습니다.
            verificationDialog: this.path !== '/recovery-email',
            // A5가 먼저 권한 받음을 알렸으면 그 표시를 지키고, 아니면 이 응답으로 알게 된 것입니다(검토 R3).
            adminGranted:
              this.snapshot.adminGranted || this.snapshot.account?.setupStep !== 'verify_email',
            ...(this.snapshot.account
              ? { account: { ...this.snapshot.account, setupStep: 'verify_email' } }
              : {}),
          });
        }
        break;
      case 'ADMIN_REQUIRED':
        this.revokeAdmin();
        break;
      case 'APP_UPDATE_REQUIRED':
        this.clearPrivateState();
        this.change({
          account: null,
          mode: 'update',
          verificationRequested: false,
          minVersion:
            typeof error.details['minVersion'] === 'string' ? error.details['minVersion'] : '',
        });
        void this.forceNavigate('/update-required');
        break;
      case 'RECOVERY_IN_PROGRESS':
        this.clearPrivateState();
        this.change({ account: null, mode: 'recovery', verificationRequested: false });
        break;
    }
  }
  /** A10 성공 뒤. 열린 인증 창은 사용자가 닫을 때까지 둡니다(완료 안내를 보이기 위해). */
  completeVerification(verified: VerifiedAccount) {
    const account = this.snapshot.account;
    if (account?.id !== verified.id || account.setupStep !== 'verify_email') return;

    this.deferredVerificationPath = null;
    // 결과 확인 본문은 인증 당시의 자료입니다. 응답 머리글에서 받은 현재 권한을 유지합니다.
    const { name, ...current } = account;
    const updated: MyAccount = {
      ...verified,
      ...current,
      setupStep: null,
      recoveryEmail: current.role === 'admin' ? verified.recoveryEmail : null,
      recoveryNotice: current.recoveryNotice ?? null,
    };
    // 진행 중인 이전 A5 응답이 방금 받은 인증 결과를 덮지 않도록 취소합니다.
    const queryKey = ['account', verified.id];
    void this.queryClient.cancelQueries({ queryKey });
    this.queryClient.setQueryData(queryKey, updated);
    this.change({
      verificationRequested: false,
      adminGranted: false,
      account: { ...updated, name },
    });
    for (const unit of this.units.values()) unit.resume();
  }
  /** 인증 창을 닫습니다. 인증을 마치지 않았으면 입력은 남고 저장은 막힌 채, 다음 이동은 S-03입니다(API T8). */
  closeVerificationDialog() {
    this.change({ verificationDialog: false });
  }
  async checkRecovery() {
    const generation = this.generation;
    if (this.snapshot.mode !== 'recovery') return;
    const account = await accountsApi(this.api).me();
    if (this.generation !== generation || this.snapshot.mode !== 'recovery') return;
    this.change({ mode: 'normal' });
    this.acceptAccount(account);
    this.refreshAccount(account);
  }
}
