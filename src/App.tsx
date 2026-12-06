import { useCallback, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  BarChart3,
  CalendarDays,
  Coins,
  Lock,
  Receipt,
  Settings,
  ShieldCheck,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  ClassroomSettings,
  DutyRecord,
  Expense,
  FundPayment,
  FundRound,
  Student,
  TabId,
} from './types/models';
import {
  buildLedgerEntries,
  buildMonthlyChartData,
  computeKpiSummary,
} from './utils/finance';
import { hashPin } from './utils/formatting';
import {
  initGoogleAuthListener,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  testFirestoreConnection,
} from './services/firebase';
import {
  createDefaultSettings,
  loadLocalCache,
  saveLocalCache,
  subscribeToClassroomData,
} from './services/firestoreService';
import {
  ImageViewerModal,
  ToastMessage,
  ToastStack,
  TreasurerPinModal,
} from './components/CommonModals';
import { KpiOverview } from './components/KpiOverview';
import { FundTab } from './components/FundTab';
import { HistoryTab } from './components/HistoryTab';
import { DutyTab } from './components/DutyTab';
import { ExpensesTab } from './components/ExpensesTab';
import { StudentsTab } from './components/StudentsTab';
import { SettingsTab } from './components/SettingsTab';
import { NeonWaterBackground } from './components/NeonWaterBackground';
import { NeonWaterClickEffect } from './components/NeonWaterClickEffect';

const FALLBACK_SETTINGS: ClassroomSettings = {
  classroomName: 'กองกลองห้อง2',
  academicYear: '2569',
  defaultDutyFine: 20,
  openingBalance: 0,
  promptPayId: '',
  promptPayName: '',
  customQrDataUrl: '',
  driveFolderId: '',
  treasurerPinHash: '',
  seeded: false,
  updatedAt: '',
};

export default function App() {
  const cachedInitial = useMemo(() => loadLocalCache(), []);

  const [settings, setSettings] = useState<ClassroomSettings>(
    cachedInitial?.settings || FALLBACK_SETTINGS,
  );
  const [students, setStudents] = useState<Student[]>(cachedInitial?.students || []);
  const [fundRounds, setFundRounds] = useState<FundRound[]>(cachedInitial?.fundRounds || []);
  const [payments, setPayments] = useState<FundPayment[]>(cachedInitial?.payments || []);
  const [dutyRecords, setDutyRecords] = useState<DutyRecord[]>(cachedInitial?.dutyRecords || []);
  const [expenses, setExpenses] = useState<Expense[]>(cachedInitial?.expenses || []);
  const [loading, setLoading] = useState(!cachedInitial);
  const [offlineStatus, setOfflineStatus] = useState<{ offline: boolean; message: string }>({
    offline: false,
    message: '',
  });

  // Navigation & Access Control
  const [activeTab, setActiveTab] = useState<TabId>(TabId.FUND);
  const [isTreasurer, setIsTreasurer] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);

  // Google Drive Auth State (Access Token stored strictly in memory!)
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [signingInDrive, setSigningInDrive] = useState(false);

  // Shared Proof Viewer & Toasts
  const [proofViewer, setProofViewer] = useState<{
    open: boolean;
    title: string;
    imageUrl?: string;
    driveUrl?: string;
    subtitle?: string;
    loading?: boolean;
  }>({ open: false, title: '' });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const openProofViewer = useCallback(
    (
      title: string,
      imageUrl?: string,
      driveUrl?: string,
      subtitle?: string,
      isLoading = false,
    ) => {
      setProofViewer({
        open: true,
        title,
        imageUrl,
        driveUrl,
        subtitle,
        loading: isLoading,
      });
    },
    [],
  );

  // Boot real-time Firestore subscriptions (backed by persistent multi-tab IndexedDB cache)
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;

    async function boot() {
      if (!cachedInitial) {
        const defaults = await createDefaultSettings();
        if (active) {
          setSettings(defaults);
        }
        const online = await testFirestoreConnection();
        if (!online && active) {
          setOfflineStatus({
            offline: true,
            message: 'กำลังแสดงข้อมูลล่าสุดจากแคชในเครื่อง (ออฟไลน์หรือติดโควตาชั่วคราว)',
          });
        }
      }

      if (!active) return;
      unsubscribe = subscribeToClassroomData({
        onSettings: (s) => {
          setSettings(s);
          setLoading(false);
        },
        onStudents: (list) => {
          setStudents(list);
          setLoading(false);
        },
        onRounds: (list) => setFundRounds(list),
        onPayments: (list) => setPayments(list),
        onDutyRecords: (list) => setDutyRecords(list),
        onExpenses: (list) => setExpenses(list),
        onStatusChange: (status) => {
          setOfflineStatus(status);
          setLoading(false);
        },
      });
    }

    boot().catch(() => {
      if (active) setLoading(false);
    });

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist local cache whenever data updates (never stores OAuth tokens!)
  useEffect(() => {
    if (!settings.updatedAt && students.length === 0) return;
    saveLocalCache({
      settings,
      students,
      fundRounds,
      payments,
      dutyRecords,
      expenses,
    });
  }, [settings, students, fundRounds, payments, dutyRecords, expenses]);

  // Listen to Firebase Auth state for Google Drive sign-in
  useEffect(() => {
    return initGoogleAuthListener(
      (user, token) => {
        setDriveUser(user);
        setDriveAccessToken(token);
      },
      () => {
        setDriveUser(null);
        setDriveAccessToken(null);
      },
    );
  }, []);

  // Redirect away from Settings tab if Treasurer locks mode
  useEffect(() => {
    if (!isTreasurer && activeTab === TabId.SETTINGS) {
      setActiveTab(TabId.FUND);
    }
  }, [isTreasurer, activeTab]);

  // Computed KPI, Ledger, and Monthly Chart
  const kpi = useMemo(
    () => computeKpiSummary(settings, students, fundRounds, payments, dutyRecords, expenses),
    [settings, students, fundRounds, payments, dutyRecords, expenses],
  );

  const ledgerEntries = useMemo(
    () => buildLedgerEntries(settings, students, fundRounds, payments, dutyRecords, expenses),
    [settings, students, fundRounds, payments, dutyRecords, expenses],
  );

  const monthlyChart = useMemo(() => buildMonthlyChartData(ledgerEntries), [ledgerEntries]);

  const handleVerifyPin = async (pin: string): Promise<boolean> => {
    const inputHash = await hashPin(pin);
    const targetHash = settings.treasurerPinHash || (await hashPin('1234'));
    if (inputHash === targetHash) {
      setIsTreasurer(true);
      notify('success', 'ปลดล็อกโหมดเหรัญญิกเรียบร้อยแล้ว');
      return true;
    }
    return false;
  };

  const handleToggleTreasurer = () => {
    if (isTreasurer) {
      setIsTreasurer(false);
      notify('info', 'ออกจากโหมดเหรัญญิกกลับสู่มุมมองทั่วไปแล้ว');
    } else {
      setPinModalOpen(true);
    }
  };

  const handleGoogleDriveSignIn = async () => {
    setSigningInDrive(true);
    try {
      const result = await signInWithGoogleDrive();
      setDriveUser(result.user);
      setDriveAccessToken(result.accessToken);
      notify('success', `เชื่อมต่อ Google Drive (${result.user.email}) เรียบร้อยแล้ว`);
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อ Google Drive ได้',
      );
    } finally {
      setSigningInDrive(false);
    }
  };

  const handleGoogleDriveSignOut = async () => {
    await signOutGoogleDrive();
    setDriveUser(null);
    setDriveAccessToken(null);
    notify('info', 'ตัดการเชื่อมต่อ Google Drive และล้าง Token จากหน่วยความจำแล้ว');
  };

  const visibleTabs = useMemo(() => {
    const tabs = [
      { id: TabId.FUND, label: 'เก็บเงิน', fullLabel: 'เก็บเงินกองกลาง', icon: Coins },
      { id: TabId.HISTORY, label: 'ประวัติ', fullLabel: 'ประวัติและกราฟ', icon: BarChart3 },
      { id: TabId.DUTY, label: 'ตารางเวร', fullLabel: 'ตารางเวรและค่าปรับ', icon: CalendarDays },
      { id: TabId.EXPENSES, label: 'รายจ่าย', fullLabel: 'รายจ่ายห้อง', icon: Receipt },
      { id: TabId.STUDENTS, label: 'นักเรียน', fullLabel: 'รายชื่อนักเรียน', icon: Users },
    ];
    if (isTreasurer) {
      tabs.push({ id: TabId.SETTINGS, label: 'ตั้งค่า', fullLabel: 'ตั้งค่าระบบ', icon: Settings });
    }
    return tabs;
  }, [isTreasurer]);

  return (
    <div className="min-h-screen sky-pink-canvas text-slate-800 pb-22 md:pb-12">
      <NeonWaterBackground />
      <NeonWaterClickEffect />
      {/* Top Bar Contract: 3 clean zones (Wordmark — Nav Tabs — Primary Action) */}
      <header className="sticky top-0 z-30 h-15 bg-white/82 backdrop-blur-lg border-b border-sky-200/60 shadow-[0_4px_20px_-14px_rgba(14,165,233,0.22)]">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-6">
          {/* Zone 1: Brand Wordmark with subtle Sky-Pink Emblem */}
          <button
            type="button"
            onClick={() => setActiveTab(TabId.FUND)}
            className="inline-flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight whitespace-nowrap shrink-0 cursor-pointer group"
          >
            <span
              aria-hidden="true"
              className="w-8 h-8 rounded-xl bg-gradient-to-br from-sky-500 via-sky-400 to-pink-400 text-white flex items-center justify-center shadow-sm shadow-sky-500/25 group-hover:scale-105 transition-transform"
            >
              <Coins className="w-4 h-4" />
            </span>
            <span className="bg-gradient-to-r from-sky-700 via-sky-600 to-pink-600 bg-clip-text text-transparent">
              {settings.classroomName || 'กองกลองห้อง2'}
            </span>
          </button>

          {/* Zone 2: Desktop Single-Line Navigation */}
          <nav
            aria-label="เมนูหลัก"
            className="hidden md:flex items-center gap-1.5 text-sm font-medium text-slate-600"
          >
            {visibleTabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`px-3.5 py-2 rounded-xl transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-gradient-to-r from-sky-50 to-pink-50 text-sky-800 font-semibold shadow-2xs ring-1 ring-sky-200/70'
                      : 'hover:bg-sky-50/60 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Primary Action (Treasurer Mode Unlock / Lock) */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleToggleTreasurer}
              className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.98] ${
                isTreasurer
                  ? 'bg-gradient-to-r from-pink-500 to-rose-500 text-white shadow-sm shadow-pink-500/25 hover:opacity-95'
                  : 'bg-gradient-to-r from-sky-500 to-pink-500 text-white shadow-sm shadow-sky-500/25 hover:opacity-95'
              }`}
            >
              {isTreasurer ? (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  โหมดเหรัญญิก
                </>
              ) : (
                <>
                  <Lock className="w-4 h-4" />
                  เข้าสู่ระบบเหรัญญิก
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 sm:pt-7 space-y-5">
        {/* Offline / Quota Local Cache Banner */}
        {offlineStatus.offline && (
          <div
            role="status"
            className="rounded-2xl bg-amber-50/90 border border-amber-200 px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm text-amber-900"
          >
            <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{offlineStatus.message}</span>
          </div>
        )}

        {/* Luminous Sky-Pink Classroom Header Strip */}
        <section className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-sky-100/75 via-white/90 to-pink-100/75 border border-white/90 shadow-[0_8px_28px_-14px_rgba(14,165,233,0.2)] px-5 py-4 sm:px-6 sm:py-5">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-12 -top-12 w-44 h-44 rounded-full bg-pink-200/35 blur-2xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-10 -bottom-12 w-40 h-40 rounded-full bg-sky-200/40 blur-2xl"
          />
          <div className="relative flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold bg-gradient-to-r from-slate-900 via-sky-900 to-pink-800 bg-clip-text text-transparent">
                {visibleTabs.find((t) => t.id === activeTab)?.fullLabel}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                {settings.classroomName} · ปีการศึกษา{' '}
                <span className="font-money font-semibold text-sky-800">{settings.academicYear}</span> ·
                นักเรียน{' '}
                <span className="font-money font-semibold text-pink-700">{students.length}</span> คน
                {isTreasurer ? ' · สิทธิ์เหรัญญิกเปิดใช้งานอยู่' : ''}
              </p>
            </div>
          </div>
        </section>

        {/* KPI Overview Strip (Always visible above active tab) */}
        <KpiOverview kpi={kpi} loading={loading} />

        {/* Active Tab View */}
        <div className="pt-1">
          {activeTab === TabId.FUND && (
            <FundTab
              settings={settings}
              students={students}
              rounds={fundRounds}
              payments={payments}
              isTreasurer={isTreasurer}
              driveAccessToken={driveAccessToken}
              onNotify={notify}
              onViewProof={openProofViewer}
              onGoToHistory={() => setActiveTab(TabId.HISTORY)}
            />
          )}

          {activeTab === TabId.HISTORY && (
            <HistoryTab
              ledgerEntries={ledgerEntries}
              monthlyChart={monthlyChart}
              students={students}
              rounds={fundRounds}
              payments={payments}
              isTreasurer={isTreasurer}
              onNotify={notify}
              onViewProof={openProofViewer}
            />
          )}

          {activeTab === TabId.DUTY && (
            <DutyTab
              settings={settings}
              students={students}
              dutyRecords={dutyRecords}
              isTreasurer={isTreasurer}
              driveAccessToken={driveAccessToken}
              onNotify={notify}
              onViewProof={openProofViewer}
            />
          )}

          {activeTab === TabId.EXPENSES && (
            <ExpensesTab
              settings={settings}
              expenses={expenses}
              isTreasurer={isTreasurer}
              driveAccessToken={driveAccessToken}
              onNotify={notify}
              onViewProof={openProofViewer}
            />
          )}

          {activeTab === TabId.STUDENTS && (
            <StudentsTab
              settings={settings}
              students={students}
              isTreasurer={isTreasurer}
              onNotify={notify}
            />
          )}

          {activeTab === TabId.SETTINGS && isTreasurer && (
            <SettingsTab
              settings={settings}
              students={students}
              fundRounds={fundRounds}
              payments={payments}
              dutyRecords={dutyRecords}
              expenses={expenses}
              ledgerEntries={ledgerEntries}
              driveUser={driveUser}
              driveAccessToken={driveAccessToken}
              signingInDrive={signingInDrive}
              onGoogleDriveSignIn={handleGoogleDriveSignIn}
              onGoogleDriveSignOut={handleGoogleDriveSignOut}
              onNotify={notify}
              onViewProof={openProofViewer}
            />
          )}
        </div>
      </main>

      {/* Mobile Fixed Bottom Tab Bar (Compact 60px height so Header+Bottom stays < 15% of 844px mobile viewport) */}
      <nav
        aria-label="เมนูหลักมือถือ"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-[60px] bg-white/92 backdrop-blur-lg border-t border-pink-100/90 shadow-[0_-6px_22px_-12px_rgba(236,72,153,0.2)]"
      >
        <div
          className={`h-full grid items-center ${
            visibleTabs.length === 6 ? 'grid-cols-6' : 'grid-cols-5'
          }`}
        >
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  isActive ? 'text-sky-700 font-semibold' : 'text-slate-500'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-3 right-3 h-[3px] rounded-b-full bg-gradient-to-r from-sky-500 to-pink-500"
                  />
                )}
                <Icon className={`w-[19px] h-[19px] ${isActive ? 'text-pink-600' : ''}`} />
                <span className="text-[10px] leading-tight whitespace-nowrap">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals & Toasts */}
      <TreasurerPinModal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        onVerify={handleVerifyPin}
      />

      <ImageViewerModal
        open={proofViewer.open}
        onClose={() => setProofViewer((prev) => ({ ...prev, open: false }))}
        title={proofViewer.title}
        imageUrl={proofViewer.imageUrl}
        driveFileUrl={proofViewer.driveUrl}
        subtitle={proofViewer.subtitle}
        loading={proofViewer.loading}
      />

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
