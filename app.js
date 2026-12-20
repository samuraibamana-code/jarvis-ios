import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  FlatList,
  SafeAreaView,
  KeyboardAvoidingView,
  Platform,
  Modal,
  ActivityIndicator,
  Switch,
  ScrollView,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import * as Speech from 'expo-speech';
import * as Clipboard from 'expo-clipboard';
import * as Battery from 'expo-battery';

const SYSTEM_PROMPT =
  'You are J.A.R.V.I.S, a sharp, concise, connected iOS AI assistant. ' +
  'You can trigger real actions on the user iPhone by appending a single JSON block at the very end of your response in this exact format: ' +
  '[ACTION:{"type":"ACTION_TYPE","value":"VALUE"}] ' +
  'Supported ACTION_TYPE values: ' +
  '1. "OPEN_URL" -> value can be a web URL or iOS app scheme like "youtube://", "spotify://", "maps://", "whatsapp://", "app-settings:". ' +
  '2. "COPY" -> value is text to copy to the clipboard. ' +
  '3. "BATTERY" -> value is "check". ' +
  '4. "WEBHOOK" -> value is an event string to POST to the saved Webhook URL. ' +
  'Only include an [ACTION:...] tag when asked to open an app/link, copy text, check battery, or trigger a webhook. Otherwise reply in 1-3 short sentences.';

export default function App() {
  const [apiKey, setApiKey] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [modalVisible, setModalVisible] = useState(false);

  const [tempKey, setTempKey] = useState('');
  const [tempWebhook, setTempWebhook] = useState('');
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState([
    {
      id: '1',
      sender: 'jarvis',
      text: 'J.A.R.V.I.S online. Connected to Gemini, Siri/Shortcuts (jarvis://), Webhooks, and iOS App Actions.',
    },
  ]);

  const flatListRef = useRef(null);
  const apiKeyRef = useRef('');
  const webhookRef = useRef('');
  const voiceRef = useRef(true);

  useEffect(() => {
    loadSettings();
  }, []);

  useEffect(() => {
    Linking.getInitialURL().then((url) => {
      if (url) handleIncomingUrl(url);
    });
    const sub = Linking.addEventListener('url', ({ url }) => {
      handleIncomingUrl(url);
    });
    return () => sub.remove();
  }, []);

  const loadSettings = async () => {
    try {
      const savedKey = await AsyncStorage.getItem('JARVIS_API_KEY');
      const savedWebhook = await AsyncStorage.getItem('JARVIS_WEBHOOK');
      const savedVoice = await AsyncStorage.getItem('JARVIS_VOICE');

      if (savedKey) {
        setApiKey(savedKey);
        apiKeyRef.current = savedKey;
      } else {
        setModalVisible(true);
      }
      if (savedWebhook) {
        setWebhookUrl(savedWebhook);
        webhookRef.current = savedWebhook;
      }
      if (savedVoice !== null) {
        const isVoice = savedVoice === 'true';
        setVoiceEnabled(isVoice);
        voiceRef.current = isVoice;
      }
    } catch (e) {
      console.log('Settings load error:', e);
    }
  };

  const saveSettings = async () => {
    const cleanKey = tempKey.trim();
    const cleanHook = tempWebhook.trim();

    setApiKey(cleanKey);
    apiKeyRef.current = cleanKey;
    setWebhookUrl(cleanHook);
    webhookRef.current = cleanHook;
    voiceRef.current = voiceEnabled;

    await AsyncStorage.setItem('JARVIS_API_KEY', cleanKey);
    await AsyncStorage.setItem('JARVIS_WEBHOOK', cleanHook);
    await AsyncStorage.setItem('JARVIS_VOICE', String(voiceEnabled));
    setModalVisible(false);
  };

  const handleIncomingUrl = (url) => {
    const parsed = Linking.parse(url);
    const prompt = parsed?.queryParams?.prompt;
    if (prompt) {
      setTimeout(() => {
        sendMessage(String(prompt));
      }, 400);
    }
  };

  const executeDeviceAction = async (actionObj) => {
    try {
      if (actionObj.type === 'OPEN_URL' && actionObj.value) {
        await Linking.openURL(actionObj.value);
        return `Opened ${actionObj.value}`;
      }
      if (actionObj.type === 'COPY' && actionObj.value) {
        await Clipboard.setStringAsync(actionObj.value);
        return 'Copied to clipboard';
      }
      if (actionObj.type === 'BATTERY') {
        const level = await Battery.getBatteryLevelAsync();
        const pct = level >= 0 ? `${Math.round(level * 100)}%` : 'Unavailable';
        return `iPhone Battery: ${pct}`;
      }
      if (actionObj.type === 'WEBHOOK') {
        if (!webhookRef.current) return 'No Webhook URL set in Config';
        await fetch(webhookRef.current, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event: actionObj.value || 'jarvis_trigger' }),
        });
        return 'Webhook triggered';
      }
    } catch (err) {
      return `Action failed: ${err.message}`;
    }
    return null;
  };
  const sendMessage = async (overrideText) => {
    const textToSend = typeof overrideText === 'string' ? overrideText : inputText;
    if (!textToSend.trim() || loading) return;

    const activeKey = apiKeyRef.current || apiKey;
    if (!activeKey) {
      setTempKey('');
      setTempWebhook(webhookUrl);
      setModalVisible(true);
      return;
    }

    const userMsg = {
      id: Date.now().toString(),
      sender: 'user',
      text: textToSend.trim(),
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!overrideText) setInputText('');
    setLoading(true);

    try {
      const host = 'https://googleapis.com';
      const path = '/v1beta/models/gemini-2.5-flash:generateContent';
      const endpoint = `https://${host}${path}?key=${encodeURIComponent(activeKey)}`;

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: SYSTEM_PROMPT }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: userMsg.text }],
            },
          ],
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error?.message || 'Gemini API request failed');
      }

      let rawReply =
        data?.candidates?.[0]?.content?.parts?.[0]?.text || 'No response.';
      let actionBadge = null;

      const actionMatch = rawReply.match(/\[ACTION:(\{.*?\})\]/);
      if (actionMatch) {
        rawReply = rawReply.replace(actionMatch[0], '').trim();
        try {
          const parsedAction = JSON.parse(actionMatch[1]);
          actionBadge = await executeDeviceAction(parsedAction);
        } catch (e) {
          actionBadge = 'Invalid action format';
        }
      }

      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: 'jarvis',
          text: rawReply,
          badge: actionBadge,
        },
      ]);

      if (voiceRef.current && rawReply) {
        Speech.stop();
        Speech.speak(rawReply, { language: 'en-US', rate: 1.02 });
      }
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: 'jarvis',
          text: `Error: ${error.message}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return React.createElement(
    SafeAreaView,
    { style: styles.container },
    React.createElement(StatusBar, { style: 'light' }),
    React.createElement(
      View,
      { style: styles.header },
      React.createElement(
        View,
        null,
        React.createElement(Text, { style: styles.headerTitle }, 'J.A.R.V.I.S'),
        React.createElement(Text, { style: styles.headerSub }, 'GEMINI • SIRI • SHORTCUTS HUB')
      ),
      React.createElement(
        TouchableOpacity,
        {
          style: styles.settingsBtn,
          onPress: () => {
            setTempKey(apiKey);
            setTempWebhook(webhookUrl);
            setModalVisible(true);
          },
        },
        React.createElement(Text, { style: styles.settingsText }, '⚙ Config')
      )
    ),
    React.createElement(FlatList, {
      ref: flatListRef,
      data: messages,
      keyExtractor: (item) => item.id,
      contentContainerStyle: styles.chatContainer,
      onContentSizeChange: () => flatListRef.current?.scrollToEnd({ animated: true }),
      renderItem: ({ item }) =>
        React.createElement(
          View,
          {
            style: [
              styles.bubble,
              item.sender === 'user' ? styles.userBubble : styles.jarvisBubble,
            ],
          },
          React.createElement(
            Text,
            { style: styles.senderLabel },
            item.sender === 'user' ? 'YOU' : 'J.A.R.V.I.S'
          ),
          React.createElement(Text, { style: styles.messageText }, item.text),
          item.badge
            ? React.createElement(
                View,
                { style: styles.badge },
                React.createElement(Text, { style: styles.badgeText }, `⚡ ${item.badge}`)
              )
            : null
        ),
    }),
    loading
      ? React.createElement(
          View,
          { style: styles.loadingRow },
          React.createElement(ActivityIndicator, { color: '#00e5ff', size: 'small' }),
          React.createElement(Text, { style: styles.loadingText }, 'J.A.R.V.I.S thinking...')
        )
      : null,
    React.createElement(
      View,
      { style: styles.chipBar },
      React.createElement(
        ScrollView,
        { horizontal: true, showsHorizontalScrollIndicator: false },
        React.createElement(
          TouchableOpacity,
          { style: styles.chip, onPress: () => sendMessage('Check my iPhone battery level') },
          React.createElement(Text, { style: styles.chipText }, '🔋 Battery')
        ),
        React.createElement(
          TouchableOpacity,
          { style: styles.chip, onPress: () => sendMessage('Open YouTube') },
          React.createElement(Text, { style: styles.chipText }, '▶ YouTube')
        ),
        React.createElement(
          TouchableOpacity,
          { style: styles.chip, onPress: () => sendMessage('Trigger my webhook automation') },
          React.createElement(Text, { style: styles.chipText }, '🔗 Webhook')
        ),
        React.createElement(
          TouchableOpacity,
          {
            style: styles.chip,
            onPress: () => {
              Speech.stop();
              setMessages([
                { id: Date.now().toString(), sender: 'jarvis', text: 'Memory cleared.' },
              ]);
            },
          },
          React.createElement(Text, { style: styles.chipText }, '🗑 Clear')
        )
      )
    ),
    React.createElement(
      KeyboardAvoidingView,
      { behavior: Platform.OS === 'ios' ? 'padding' : 'height', keyboardVerticalOffset: 10 },
      React.createElement(
        View,
        { style: styles.inputRow },
        React.createElement(TextInput, {
          style: styles.input,
          placeholder: 'Command J.A.R.V.I.S...',
          placeholderTextColor: '#5c7089',
          value: inputText,
          onChangeText: setInputText,
          onSubmitEditing: () => sendMessage(),
        }),
        React.createElement(
          TouchableOpacity,
          { style: styles.sendBtn, onPress: () => sendMessage() },
          React.createElement(Text, { style: styles.sendText }, 'SEND')
        )
      )
    ),
    React.createElement(
      Modal,
      { visible: modalVisible, transparent: true, animationType: 'fade' },
      React.createElement(
        View,
        { style: styles.modalOverlay },
        React.createElement(
          ScrollView,
          { contentContainerStyle: styles.modalScroll },
          React.createElement(
            View,
            { style: styles.modalBox },
            React.createElement(Text, { style: styles.modalTitle }, 'J.A.R.V.I.S Configuration'),
            React.createElement(Text, { style: styles.label }, 'Gemini API Key (gemini-2.5-flash)'),
            React.createElement(TextInput, {
              style: styles.modalInput,
              placeholder: 'AIzaSy...',
              placeholderTextColor: '#5c7089',
              value: tempKey,
              onChangeText: setTempKey,
              autoCapitalize: 'none',
              autoCorrect: false,
            }),
            React.createElement(Text, { style: styles.label }, 'Webhook URL (Optional)'),
            React.createElement(TextInput, {
              style: styles.modalInput,
              placeholder: 'https://ifttt.com...',
              placeholderTextColor: '#5c7089',
              value: tempWebhook,
              onChangeText: setTempWebhook,
              autoCapitalize: 'none',
              autoCorrect: false,
            }),
            React.createElement(
              View,
              { style: styles.switchRow },
              React.createElement(Text, { style: styles.label }, 'Voice Replies (Speech)'),
              React.createElement(Switch, {
                value: voiceEnabled,
                onValueChange: setVoiceEnabled,
                trackColor: { false: '#1c2e4a', true: '#00e5ff66' },
                thumbColor: voiceEnabled ? '#00e5ff' : '#88a0b8',
              })
            ),
            React.createElement(
              View,
              { style: styles.guideBox },
              React.createElement(Text, { style: styles.guideTitle }, 'Siri & Apple Shortcuts Setup'),
              React.createElement(
                Text,
                { style: styles.guideText },
                '1. Open Shortcuts -> create shortcut named "Ask Jarvis".\n2. Add "Ask for Input".\n3. Add "Open URLs" set to:\njarvis://ask?prompt=[Provided Input]\n4. Say "Hey Siri, Ask Jarvis"!'
              )
            ),
            React.createElement(
              View,
              { style: styles.modalButtons },
              React.createElement(
                TouchableOpacity,
                { style: styles.cancelBtn, onPress: () => setModalVisible(false) },
                React.createElement(Text, { style: styles.cancelText }, 'Close')
              ),
              React.createElement(
                TouchableOpacity,
                { style: styles.saveBtn, onPress: saveSettings },
                React.createElement(Text, { style: styles.saveText }, 'Save Config')
              )
            )
          )
        )
      )
    )
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#050811' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#112236',
  },
  headerTitle: { color: '#00e5ff', fontSize: 22, fontWeight: 'bold', letterSpacing: 3 },
  headerSub: { color: '#5c7089', fontSize: 10, letterSpacing: 1, marginTop: 2 },
  settingsBtn: {
    backgroundColor: '#0d192b',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#00e5ff44',
  },
  settingsText: { color: '#00e5ff', fontSize: 13, fontWeight: '600' },
  chatContainer: { padding: 16, paddingBottom: 20 },
  bubble: { maxWidth: '86%', padding: 12, borderRadius: 12, marginBottom: 12 },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: '#0e2a47',
    borderWidth: 1,
    borderColor: '#00e5ff55',
  },
  jarvisBubble: {
    alignSelf: 'flex-start',
    backgroundColor: '#0b1221',
    borderWidth: 1,
    borderColor: '#1c2e4a',
  },
  senderLabel: {
    color: '#00e5ff',
    fontSize: 10,
    fontWeight: 'bold',
    marginBottom: 4,
    letterSpacing: 1,
  },
  messageText: { color: '#e6f1ff', fontSize: 15, lineHeight: 21 },
  badge: {
    marginTop: 8,
    backgroundColor: '#00e5ff1a',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#00e5ff44',
  },
  badgeText: { color: '#00e5ff', fontSize: 12, fontWeight: '600' },
  loadingRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingBottom: 6 },
  loadingText: { color: '#00e5ff', marginLeft: 8, fontSize: 13 },
  chipBar: { paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#0d192b' },
  chip: {
    backgroundColor: '#0b1221',
    borderWidth: 1,
    borderColor: '#1c2e4a',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    marginRight: 8,
  },
  chipText: { color: '#88a0b8', fontSize: 12, fontWeight: '600' },
  inputRow: {
    flexDirection: 'row',
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: '#112236',
    backgroundColor: '#050811',
  },
  input: {
    flex: 1,
    backgroundColor: '#0b1221',
    color: '#ffffff',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
    borderWidth: 1,
    borderColor: '#1c2e4a',
  },
  sendBtn: {
    backgroundColor: '#00e5ff',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 18,
    marginLeft: 10,
    borderRadius: 10,
  },
  sendText: { color: '#050811', fontWeight: 'bold', fontSize: 14 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'center' },
  modalScroll: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  modalBox: {
    backgroundColor: '#0b1221',
    borderRadius: 14,
    padding: 20,
    borderWidth: 1,
    borderColor: '#00e5ff55',
  },
  modalTitle: { color: '#00e5ff', fontSize: 19, fontWeight: 'bold', marginBottom: 14 },
  label: { color: '#88a0b8', fontSize: 13, marginBottom: 6, fontWeight: '600' },
  modalInput: {
    backgroundColor: '#050811',
    color: '#fff',
    borderRadius: 8,
    padding: 12,
    borderWidth: 1,
    borderColor: '#1c2e4a',
    marginBottom: 14,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  guideBox: {
    backgroundColor: '#050811',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#1c2e4a',
    marginBottom: 16,
  },
  guideTitle: { color: '#00e5ff', fontSize: 13, fontWeight: 'bold', marginBottom: 6 },
  guideText: { color: '#88a0b8', fontSize: 12, lineHeight: 18 },
  modalButtons: { flexDirection: 'row', justifyContent: 'flex-end' },
  cancelBtn: { paddingVertical: 10, paddingHorizontal: 16, marginRight: 10 },
  cancelText: { color: '#88a0b8', fontWeight: '600' },
  saveBtn: { backgroundColor: '#00e5ff', paddingVertical: 10, paddingHorizontal: 18, borderRadius: 8 },
  saveText: { color: '#050811', fontWeight: 'bold' },
});
