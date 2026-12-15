/** 文档栏和工作区对话框使用同一套语言。 */
import { AcApI18n, type AcApLocale } from '@mlightcad/cad-simple-viewer'
const keys = [
  'history',
  'full',
  'normal',
  'dirty',
  'saved',
  'layers',
  'newLayer',
  'locked',
  'frozen',
  'off',
  'skipped',
  'cancel',
  'apply',
  'summary',
  'place',
  'source',
  'manual',
  'upload',
  'restore',
  'ai',
  'exists',
  'invalid',
  'more',
  'copyInfo',
  'search',
  'create',
  'back',
  'work',
  'saveOpen',
  'finish'
] as const
const labels: Record<AcApLocale, string> = {
  zh: '版本历史|全屏|退出全屏|未保存|已保存|图层管理|新建图层|已锁定|已冻结|已关闭|已跳过对象|取消|确认|修改说明（选填）|保存位置|来源图纸|手工编辑|原始上传|历史恢复|AI 改图|名称已存在|请输入有效名称|更多操作|保存后打开新图纸，保留原图和历史版本。|搜索图层|创建|返回预览|当前工作区|保存并打开|结束命令',
  en: 'Version history|Full screen|Exit full screen|Unsaved|Saved|Layer manager|New layer|Locked|Frozen|Off|Objects skipped|Cancel|Confirm|Change note (optional)|Location|Source drawing|Manual edit|Upload|Restored|AI edit|Name already exists|Enter a valid name|More actions|The new drawing will open. The original and its history are retained.|Search layers|Create|Back to preview|Current workspace|Save and open|End command',
  ja: '版履歴|全画面|全画面を終了|未保存|保存済み|画層管理|新規画層|ロック中|フリーズ|非表示|除外した図形|キャンセル|確認|変更内容（任意）|保存先|元の図面|手動編集|アップロード|復元|AI 編集|同名の項目があります|有効な名前を入力してください|その他の操作|元の図面と履歴を保存し、新しい図面を開きます。|画層を検索|作成|プレビューに戻る|現在の作業領域|保存して開く|コマンドを終了',
  ko: '버전 기록|전체 화면|전체 화면 종료|저장 안 됨|저장됨|도면층 관리|새 도면층|잠김|동결|꺼짐|건너뛴 객체|취소|확인|변경 설명(선택)|저장 위치|원본 도면|수동 편집|업로드|복원|AI 편집|이미 사용 중인 이름입니다|올바른 이름을 입력하세요|추가 작업|원본과 기록을 보존하고 새 도면을 엽니다.|도면층 검색|만들기|미리보기로 돌아가기|현재 작업공간|저장 후 열기|명령 종료',
  tr: 'Sürüm geçmişi|Tam ekran|Tam ekrandan çık|Kaydedilmedi|Kaydedildi|Katman yöneticisi|Yeni katman|Kilitli|Donmuş|Kapalı|Atlanan nesneler|İptal|Onayla|Değişiklik notu (isteğe bağlı)|Konum|Kaynak çizim|Elle düzenleme|Yükleme|Geri yükleme|YZ düzenlemesi|Ad zaten kullanılıyor|Geçerli bir ad girin|Diğer işlemler|Yeni çizim açılır. Asıl çizim ve geçmişi korunur.|Katman ara|Oluştur|Önizlemeye dön|Geçerli çalışma alanı|Kaydet ve aç|Komutu bitir',
  cs: 'Historie verzí|Celá obrazovka|Ukončit celou obrazovku|Neuloženo|Uloženo|Správce hladin|Nová hladina|Zamknuto|Zmrazeno|Vypnuto|Vynechané objekty|Zrušit|Potvrdit|Popis změn (volitelný)|Umístění|Zdrojový výkres|Ruční úprava|Nahrání|Obnovení|Úprava AI|Název již existuje|Zadejte platný název|Další akce|Otevře se nový výkres. Původní výkres a historie zůstanou zachovány.|Hledat hladiny|Vytvořit|Zpět na náhled|Aktuální pracovní prostor|Uložit a otevřít|Ukončit příkaz',
  ar: 'سجل الإصدارات|ملء الشاشة|الخروج من ملء الشاشة|غير محفوظ|محفوظ|إدارة الطبقات|طبقة جديدة|مقفلة|مجمدة|متوقفة|عناصر تم تخطيها|إلغاء|تأكيد|وصف التغيير (اختياري)|موقع الحفظ|الرسم الأصلي|تعديل يدوي|رفع الملف|استعادة|تعديل بالذكاء الاصطناعي|الاسم مستخدم|أدخل اسماً صالحاً|إجراءات إضافية|سيُفتح الرسم الجديد مع الاحتفاظ بالأصل وسجله.|بحث في الطبقات|إنشاء|العودة للمعاينة|مساحة العمل الحالية|حفظ وفتح|إنهاء الأمر'
}
for (const [locale, text] of Object.entries(labels)) {
  const values = text.split('|')
  AcApI18n.registerMessage(locale as AcApLocale, {
    etDsh: {
      workspace: Object.fromEntries(keys.map((key, i) => [key, values[i]]))
    }
  })
}
export const workspaceText = (key: (typeof keys)[number]) =>
  AcApI18n.t('etDsh.workspace.' + key)
