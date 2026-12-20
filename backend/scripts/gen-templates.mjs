// One-off generator: node scripts/gen-templates.mjs  ->  writes migrations/003_reminders.sql (100 templates).
// The generated SQL is the source of truth; edit templates later through the admin API/app, not by re-running this.
// Each message = opening + core + closing, picked so that all 100 are unique. Hindi/Marathi should be reviewed by a native speaker.
import fs from 'node:fs';

const G = {
  EN: {
    FORMAL: [['Dear {{customer_name}},', 'Respected {{customer_name}},'],
      ['This is a gentle reminder that an amount of {{outstanding_amount}} is pending for your {{package_name}} car cleaning service at {{society_name}}, flat {{flat_number}}.',
       'Our records show an outstanding balance of {{outstanding_amount}} against your {{package_name}} package (flat {{flat_number}}, {{society_name}}).',
       'We would like to bring to your notice a pending amount of {{outstanding_amount}} for the car cleaning service provided at {{society_name}}, flat {{flat_number}}.'],
      ['We would be grateful if you could clear it at your earliest convenience. Regards, {{business_name}}', 'Kindly arrange the payment at your convenience. Thank you, {{business_name}}']],
    FRIENDLY: [['Hi {{customer_name}}!', "Hello {{customer_name}}, hope you're doing well!"],
      ['Just a friendly nudge: {{outstanding_amount}} is pending for your {{package_name}} car cleaning (flat {{flat_number}}, {{society_name}}).',
       'Your car has been shining thanks to the {{package_name}} package! A balance of {{outstanding_amount}} is still open for flat {{flat_number}}.',
       'Quick reminder from us - {{outstanding_amount}} is due for the car cleaning service at {{society_name}}, flat {{flat_number}}.'],
      ['Whenever you get a moment, please settle it. Thanks a lot! - {{business_name}}', 'Thank you for being with us! - {{business_name}}']],
    POLITE_FOLLOWUP: [['Dear {{customer_name}},', 'Hello {{customer_name}},'],
      ['Following up on our earlier message: {{outstanding_amount}} is still pending for your {{package_name}} car cleaning at flat {{flat_number}}, {{society_name}}.',
       'We may have caught you at a busy time - a balance of {{outstanding_amount}} remains for your car cleaning service (flat {{flat_number}}).',
       'In case our previous reminder was missed, an amount of {{outstanding_amount}} is still due for your {{package_name}} package at {{society_name}}.'],
      ['If you have already paid, please ignore this message. Thank you, {{business_name}}', 'Please let us know if you need any help with the payment. Regards, {{business_name}}']],
    SHORT: [['Hi {{customer_name}},', 'Namaste {{customer_name}},'],
      ['{{outstanding_amount}} is pending for car cleaning (flat {{flat_number}}).', 'Car cleaning dues: {{outstanding_amount}} ({{package_name}}, flat {{flat_number}}).', 'Pending balance {{outstanding_amount}} - {{society_name}}, flat {{flat_number}}.'],
      ['Thanks! {{business_name}}', '- {{business_name}}']],
    MONTHLY_PACKAGE: [['Dear {{customer_name}},', 'Hello {{customer_name}},'],
      ['Your monthly {{package_name}} car cleaning package for flat {{flat_number}}, {{society_name}} has a balance of {{outstanding_amount}} to be paid.',
       'The monthly fee for your {{package_name}} package is due. Current outstanding: {{outstanding_amount}} (flat {{flat_number}}).',
       'Thank you for subscribing to our {{package_name}} monthly package. Please note that {{outstanding_amount}} is pending for flat {{flat_number}}, {{society_name}}.'],
      ['Kindly pay at your convenience so the daily cleaning continues smoothly. {{business_name}}', 'Thank you for your continued trust. {{business_name}}']],
    PENDING_BALANCE: [['Hello {{customer_name}},', 'Dear {{customer_name}},'],
      ['Your current pending balance is {{outstanding_amount}} for flat {{flat_number}}, {{society_name}} ({{package_name}} package).',
       'Balance pending as of today: {{outstanding_amount}}. Flat {{flat_number}}, {{society_name}}.',
       'Please note the remaining balance of {{outstanding_amount}} on your {{package_name}} account (flat {{flat_number}}).'],
      ['Partial payments are welcome. Thank you, {{business_name}}', 'You can pay by cash or UPI. Regards, {{business_name}}']],
    CONVERSATIONAL: [['Hey {{customer_name}}, hope your day is going well.', 'Good morning {{customer_name}}!'],
      ["I wanted to check in about the {{outstanding_amount}} that's pending for the {{package_name}} car cleaning at flat {{flat_number}}, {{society_name}}.",
       'Quick note about your car cleaning account: it shows {{outstanding_amount}} due for flat {{flat_number}} in {{society_name}}.',
       'Could you please look at the pending {{outstanding_amount}} for the {{package_name}} service at flat {{flat_number}} when you get a chance?'],
      ['Let me know if anything is unclear. - {{business_name}}', 'Thanks so much! - {{business_name}}']],
  },
  HI: {
    FORMAL: [['आदरणीय {{customer_name}} जी,', 'नमस्कार {{customer_name}} जी,'],
      ['आपकी {{package_name}} कार सफ़ाई सेवा ({{society_name}}, फ़्लैट {{flat_number}}) का {{outstanding_amount}} बकाया है।',
       'हमारे रिकॉर्ड के अनुसार फ़्लैट {{flat_number}}, {{society_name}} की कार सफ़ाई का {{outstanding_amount}} भुगतान शेष है।',
       'यह विनम्र सूचना है कि आपके {{package_name}} पैकेज का {{outstanding_amount}} बकाया है (फ़्लैट {{flat_number}})।'],
      ['कृपया सुविधानुसार भुगतान कर दें। धन्यवाद, {{business_name}}', 'आपके सहयोग के लिए आभारी हैं। {{business_name}}']],
    FRIENDLY: [['नमस्ते {{customer_name}} जी!', 'हेलो {{customer_name}} जी, आशा है आप ठीक होंगे!'],
      ['छोटी सी याद दिलाना था - आपकी {{package_name}} कार सफ़ाई का {{outstanding_amount}} बाकी है (फ़्लैट {{flat_number}}, {{society_name}})।',
       'आपकी गाड़ी चमकती रहे! फ़्लैट {{flat_number}} का {{outstanding_amount}} अभी बाकी है।',
       'कार सफ़ाई सेवा का {{outstanding_amount}} बकाया है, {{society_name}}, फ़्लैट {{flat_number}}।'],
      ['जब समय मिले, कृपया भुगतान कर दें। धन्यवाद! - {{business_name}}', 'हमारे साथ बने रहने के लिए शुक्रिया! - {{business_name}}']],
    POLITE_FOLLOWUP: [['नमस्कार {{customer_name}} जी,', 'आदरणीय {{customer_name}} जी,'],
      ['हमारे पिछले संदेश के संदर्भ में - आपकी {{package_name}} कार सफ़ाई का {{outstanding_amount}} अभी भी बाकी है (फ़्लैट {{flat_number}}, {{society_name}})।',
       'शायद आप व्यस्त रहे होंगे। फ़्लैट {{flat_number}} की कार सफ़ाई का {{outstanding_amount}} अभी बकाया है।',
       'यदि पिछला संदेश छूट गया हो तो कृपया ध्यान दें: {{society_name}} में आपके {{package_name}} पैकेज का {{outstanding_amount}} बाकी है।'],
      ['यदि आप भुगतान कर चुके हैं तो कृपया इस संदेश को अनदेखा करें। धन्यवाद, {{business_name}}', 'भुगतान में कोई सहायता चाहिए तो बताइए। {{business_name}}']],
    SHORT: [['{{customer_name}} जी,', 'नमस्ते {{customer_name}} जी,'],
      ['कार सफ़ाई का {{outstanding_amount}} बाकी है (फ़्लैट {{flat_number}})।', '{{package_name}} का बकाया: {{outstanding_amount}}, फ़्लैट {{flat_number}}।', '{{society_name}}, फ़्लैट {{flat_number}} - बाकी राशि {{outstanding_amount}}।'],
      ['धन्यवाद। {{business_name}}', '- {{business_name}}']],
    MONTHLY_PACKAGE: [['नमस्कार {{customer_name}} जी,', 'आदरणीय {{customer_name}} जी,'],
      ['आपके मासिक {{package_name}} कार सफ़ाई पैकेज (फ़्लैट {{flat_number}}, {{society_name}}) का {{outstanding_amount}} भुगतान शेष है।',
       'आपके {{package_name}} पैकेज की मासिक फ़ीस देय है। कुल बकाया: {{outstanding_amount}} (फ़्लैट {{flat_number}})।',
       'हमारा {{package_name}} मासिक पैकेज चुनने के लिए धन्यवाद। फ़्लैट {{flat_number}}, {{society_name}} का {{outstanding_amount}} बाकी है।'],
      ['कृपया समय पर भुगतान करें ताकि रोज़ाना सफ़ाई सुचारू रूप से चलती रहे। {{business_name}}', 'आपके निरंतर विश्वास के लिए धन्यवाद। {{business_name}}']],
    PENDING_BALANCE: [['नमस्कार {{customer_name}} जी,', '{{customer_name}} जी,'],
      ['आज की स्थिति में आपका बकाया शेष {{outstanding_amount}} है (फ़्लैट {{flat_number}}, {{society_name}}, {{package_name}} पैकेज)।',
       'आपके {{package_name}} खाते में {{outstanding_amount}} बाकी है। फ़्लैट {{flat_number}}।',
       'कृपया ध्यान दें - {{society_name}}, फ़्लैट {{flat_number}} का शेष बकाया {{outstanding_amount}} है।'],
      ['आंशिक भुगतान भी स्वीकार है। धन्यवाद, {{business_name}}', 'आप नकद या UPI से भुगतान कर सकते हैं। {{business_name}}']],
    CONVERSATIONAL: [['नमस्ते {{customer_name}} जी, आशा है आपका दिन अच्छा जा रहा है।', 'सुप्रभात {{customer_name}} जी!'],
      ['आपके {{package_name}} कार सफ़ाई खाते (फ़्लैट {{flat_number}}, {{society_name}}) में {{outstanding_amount}} बाकी दिख रहा है।',
       'फ़्लैट {{flat_number}} की कार सफ़ाई का {{outstanding_amount}} बाकी है, क्या आप एक बार देख लेंगे?',
       'आपके {{package_name}} पैकेज का {{outstanding_amount}} अभी बाकी है, जब सुविधा हो तब भुगतान कर दीजिए।'],
      ['कोई सवाल हो तो बेझिझक बताइए। - {{business_name}}', 'बहुत धन्यवाद! - {{business_name}}']],
  },
  MR: {
    FORMAL: [['आदरणीय {{customer_name}},', 'नमस्कार {{customer_name}},'],
      ['आपल्या {{package_name}} कार स्वच्छता सेवेचे ({{society_name}}, फ्लॅट {{flat_number}}) {{outstanding_amount}} बाकी आहेत.',
       'आमच्या नोंदींनुसार फ्लॅट {{flat_number}}, {{society_name}} येथील कार स्वच्छतेचे {{outstanding_amount}} प्रलंबित आहेत.',
       'आपल्या {{package_name}} पॅकेजची {{outstanding_amount}} रक्कम थकीत आहे (फ्लॅट {{flat_number}}).'],
      ['कृपया सोयीनुसार भरणा करावा. धन्यवाद, {{business_name}}', 'आपल्या सहकार्याबद्दल आभारी आहोत. {{business_name}}']],
    FRIENDLY: [['नमस्कार {{customer_name}}!', 'हाय {{customer_name}}, आशा आहे सगळं छान चाललंय!'],
      ['छोटीशी आठवण - आपल्या {{package_name}} कार स्वच्छतेचे {{outstanding_amount}} बाकी आहेत (फ्लॅट {{flat_number}}, {{society_name}}).',
       'आपली गाडी चमकत राहो! फ्लॅट {{flat_number}} चे {{outstanding_amount}} अजून बाकी आहेत.',
       'कार स्वच्छता सेवेचे {{outstanding_amount}} देय आहेत, {{society_name}}, फ्लॅट {{flat_number}}.'],
      ['वेळ मिळाल्यावर कृपया भरणा करा. खूप धन्यवाद! - {{business_name}}', 'आमच्यासोबत राहिल्याबद्दल धन्यवाद! - {{business_name}}']],
    POLITE_FOLLOWUP: [['नमस्कार {{customer_name}},', 'आदरणीय {{customer_name}},'],
      ['आमच्या मागील संदेशाच्या संदर्भात - आपल्या {{package_name}} कार स्वच्छतेचे {{outstanding_amount}} अजूनही बाकी आहेत (फ्लॅट {{flat_number}}, {{society_name}}).',
       'कदाचित आपण व्यस्त असाल. फ्लॅट {{flat_number}} च्या कार स्वच्छतेचे {{outstanding_amount}} अद्याप प्रलंबित आहेत.',
       'मागील संदेश चुकला असल्यास कृपया लक्षात घ्यावे: {{society_name}} येथील आपल्या {{package_name}} पॅकेजचे {{outstanding_amount}} बाकी आहेत.'],
      ['आपण आधीच भरणा केला असल्यास कृपया हा संदेश दुर्लक्षित करा. धन्यवाद, {{business_name}}', 'भरणा करण्यात काही मदत हवी असल्यास कळवा. {{business_name}}']],
    SHORT: [['{{customer_name}},', 'नमस्कार {{customer_name}},'],
      ['कार स्वच्छतेचे {{outstanding_amount}} बाकी (फ्लॅट {{flat_number}}).', '{{package_name}} थकबाकी: {{outstanding_amount}}, फ्लॅट {{flat_number}}.', '{{society_name}}, फ्लॅट {{flat_number}} - बाकी रक्कम {{outstanding_amount}}.'],
      ['धन्यवाद. {{business_name}}', '- {{business_name}}']],
    MONTHLY_PACKAGE: [['नमस्कार {{customer_name}},', 'आदरणीय {{customer_name}},'],
      ['आपल्या मासिक {{package_name}} कार स्वच्छता पॅकेजचे (फ्लॅट {{flat_number}}, {{society_name}}) {{outstanding_amount}} भरणे बाकी आहे.',
       'आपल्या {{package_name}} पॅकेजचे मासिक शुल्क देय आहे. एकूण थकबाकी: {{outstanding_amount}} (फ्लॅट {{flat_number}}).',
       'आमचे {{package_name}} मासिक पॅकेज निवडल्याबद्दल धन्यवाद. फ्लॅट {{flat_number}}, {{society_name}} चे {{outstanding_amount}} बाकी आहेत.'],
      ['कृपया वेळेवर भरणा करा म्हणजे रोजची स्वच्छता सुरळीत चालू राहील. {{business_name}}', 'आपल्या सततच्या विश्वासाबद्दल धन्यवाद. {{business_name}}']],
    PENDING_BALANCE: [['नमस्कार {{customer_name}},', '{{customer_name}},'],
      ['आजच्या स्थितीनुसार आपली शिल्लक थकबाकी {{outstanding_amount}} आहे (फ्लॅट {{flat_number}}, {{society_name}}, {{package_name}} पॅकेज).',
       'आपल्या {{package_name}} खात्यात {{outstanding_amount}} बाकी आहेत. फ्लॅट {{flat_number}}.',
       'कृपया लक्षात घ्या - {{society_name}}, फ्लॅट {{flat_number}} ची उर्वरित थकबाकी {{outstanding_amount}} आहे.'],
      ['अंशतः भरणा देखील चालेल. धन्यवाद, {{business_name}}', 'आपण रोख किंवा UPI ने भरणा करू शकता. {{business_name}}']],
    CONVERSATIONAL: [['नमस्कार {{customer_name}}, आशा आहे आपला दिवस छान जात आहे.', 'सुप्रभात {{customer_name}}!'],
      ['आपल्या {{package_name}} कार स्वच्छता खात्यात (फ्लॅट {{flat_number}}, {{society_name}}) {{outstanding_amount}} बाकी दिसत आहेत.',
       'फ्लॅट {{flat_number}} च्या कार स्वच्छतेचे {{outstanding_amount}} बाकी आहेत, कृपया एकदा पाहाल का?',
       'आपल्या {{package_name}} पॅकेजचे {{outstanding_amount}} अजून बाकी आहेत, सोयीनुसार भरणा करा.'],
      ['काही शंका असल्यास बिनधास्त कळवा. - {{business_name}}', 'खूप धन्यवाद! - {{business_name}}']],
  },
};

const COUNTS = {
  EN: { FORMAL: 6, FRIENDLY: 6, POLITE_FOLLOWUP: 6, SHORT: 6, MONTHLY_PACKAGE: 6, PENDING_BALANCE: 5, CONVERSATIONAL: 5 },
  HI: { FORMAL: 4, FRIENDLY: 4, POLITE_FOLLOWUP: 4, SHORT: 4, MONTHLY_PACKAGE: 4, PENDING_BALANCE: 5, CONVERSATIONAL: 5 },
  MR: { FORMAL: 4, FRIENDLY: 4, POLITE_FOLLOWUP: 4, SHORT: 4, MONTHLY_PACKAGE: 4, PENDING_BALANCE: 5, CONVERSATIONAL: 5 },
};

const rows = [];
for (const lang of Object.keys(G)) for (const tone of Object.keys(G[lang])) {
  const [open, core, close] = G[lang][tone];
  for (let i = 0; i < COUNTS[lang][tone]; i++) {
    const k = (i * 5) % 12; // 12 combos, step 5 is coprime with 12 => distinct
    const o = k % 2, c = Math.floor(k / 2) % 3, e = Math.floor(k / 6);
    rows.push([lang, tone, `${open[o]} ${core[c]} ${close[e]}`]);
  }
}
if (rows.length !== 100 || new Set(rows.map((r) => r[2])).size !== 100) throw new Error('need exactly 100 unique templates, got ' + rows.length);

const sql = `-- Generated by scripts/gen-templates.mjs. 100 unique reminder templates (EN 40, HI 30, MR 30). Hindi/Marathi: please have a native speaker review.
BEGIN;
ALTER TABLE whatsapp_reminder_logs ADD COLUMN IF NOT EXISTS skip_reason TEXT;
ALTER TABLE whatsapp_reminder_logs ADD COLUMN IF NOT EXISTS template_text TEXT;   -- the template exactly as picked (before placeholders were filled)
ALTER TABLE whatsapp_reminder_logs ADD COLUMN IF NOT EXISTS failed_at TIMESTAMPTZ;
INSERT INTO reminder_templates(language, tone, message) VALUES
${rows.map((r) => `  ('${r[0]}', '${r[1]}', '${r[2].replace(/'/g, "''")}')`).join(',\n')}
ON CONFLICT (message) DO NOTHING;
COMMIT;
`;
fs.writeFileSync(new URL('../migrations/003_reminders.sql', import.meta.url), sql, 'utf8');
console.log('wrote 003_reminders.sql with', rows.length, 'templates');
