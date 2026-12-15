/** 注册画布内“选取确认条”的文案,跟随 CAD 查看器当前语言。 */

import type { AcApLocale } from '@mlightcad/cad-simple-viewer'
import { AcApI18n } from '@mlightcad/cad-simple-viewer'

const pickMessages: Record<string, Record<string, string>> = {
  en: {
    panelTitle: 'Add selection to chat',
    selected: 'Selected {count}',
    tooMany: 'Select 200 objects or fewer.',
    confirm: 'Add to chat',
    cancel: 'Cancel',
    purposeTarget: 'Target',
    purposeReference: 'Reference',
    purposePreserve: 'Preserve'
  },
  zh: {
    panelTitle: '将选取内容加入聊天',
    selected: '已选 {count} 项',
    tooMany: '所选图元超过 200 个，请缩小选区。',
    confirm: '加入聊天',
    cancel: '取消',
    purposeTarget: '修改目标',
    purposeReference: '参考',
    purposePreserve: '保留'
  },
  ja: {
    panelTitle: '選択内容をチャットに追加',
    selected: '{count} 件選択中',
    tooMany: '選択する図形を 200 個以下にしてください。',
    confirm: 'チャットに追加',
    cancel: 'キャンセル',
    purposeTarget: '変更対象',
    purposeReference: '参照',
    purposePreserve: '保持'
  },
  ko: {
    panelTitle: '선택 항목을 채팅에 추가',
    selected: '{count}개 선택됨',
    tooMany: '객체를 200개 이하로 선택하세요.',
    confirm: '채팅에 추가',
    cancel: '취소',
    purposeTarget: '수정 대상',
    purposeReference: '참조',
    purposePreserve: '유지'
  },
  tr: {
    panelTitle: 'Seçimi sohbete ekle',
    selected: '{count} seçildi',
    tooMany: 'En fazla 200 nesne seçin.',
    confirm: 'Sohbete ekle',
    cancel: 'Vazgeç',
    purposeTarget: 'Hedef',
    purposeReference: 'Referans',
    purposePreserve: 'Koru'
  },
  cs: {
    panelTitle: 'Přidat výběr do chatu',
    selected: 'Vybráno: {count}',
    tooMany: 'Vyberte nejvýše 200 objektů.',
    confirm: 'Přidat do chatu',
    cancel: 'Zrušit',
    purposeTarget: 'Cíl',
    purposeReference: 'Referenční',
    purposePreserve: 'Zachovat'
  },
  ar: {
    panelTitle: 'إضافة التحديد إلى المحادثة',
    selected: 'تم التحديد: {count}',
    tooMany: 'حدد 200 عنصر أو أقل.',
    confirm: 'إضافة إلى المحادثة',
    cancel: 'إلغاء',
    purposeTarget: 'هدف التعديل',
    purposeReference: 'مرجع',
    purposePreserve: 'إبقاء'
  }
}

for (const [locale, messages] of Object.entries(pickMessages)) {
  AcApI18n.registerMessage(locale as AcApLocale, { etDsh: { pick: messages } })
}
