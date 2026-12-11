import React, { useState, useEffect, useRef } from 'react';
import { io } from 'socket.io-client';

function getInitialApiUrl() {
  if (import.meta.env.VITE_API_URL) return import.meta.env.VITE_API_URL;
  const saved = localStorage.getItem('oh_server_url');
  if (saved && !saved.includes(':4000')) return saved;
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http') && window.location.hostname) {
    return window.location.origin;
  }
  return 'http://localhost:4000';
}

export default function App() {
  const [serverUrl, setServerUrl] = useState(getInitialApiUrl);
  const [showServerInput, setShowServerInput] = useState(false);

  const [token, setToken] = useState(() => localStorage.getItem('oh_token') || '');
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('oh_user') || 'null');
    } catch {
      return null;
    }
  });

  // Login & Google Sign-In State
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [googleClientId, setGoogleClientId] = useState(() => import.meta.env.VITE_GOOGLE_CLIENT_ID || '');
  const [googleSetup, setGoogleSetup] = useState(null);
  const [setupName, setSetupName] = useState('');
  const [setupDept, setSetupDept] = useState('General');
  const googleBtnRef = useRef(null);

  // Sidebar & Chats
  const [sideTab, setSideTab] = useState('chats'); // 'chats' | 'contacts'
  const [sideFilter, setSideFilter] = useState('');
  const [channels, setChannels] = useState([]);
  const [staff, setStaff] = useState([]);
  const [onlineIds, setOnlineIds] = useState([]);
  const [activeChannel, setActiveChannel] = useState(null);
  const [unreadMap, setUnreadMap] = useState({});

  // Pending Approvals & Role Management (Admin)
  const [pendingUsers, setPendingUsers] = useState([]);
  const [pendingRoleMap, setPendingRoleMap] = useState({});
  const [showApprovalsModal, setShowApprovalsModal] = useState(false);
  const [roleUpdatingId, setRoleUpdatingId] = useState(null);

  // Conversation & Vault
  const [viewTab, setViewTab] = useState('chat'); // 'chat' | 'docs' | 'links' | 'pinned'
  const [messages, setMessages] = useState([]);
  const [vault, setVault] = useState({ files: [], links: [], pinned: [] });
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [activityLabel, setActivityLabel] = useState('');

  // Voice Note Recorder
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordTimerRef = useRef(null);

  // WebRTC Audio / Video Call & Screen Share State
  const [callState, setCallState] = useState(null);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [callDuration, setCallDuration] = useState(0);

  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const pendingCandidatesRef = useRef([]);
  const callTimerRef = useRef(null);

  // Admin & SaaS Modals
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [staffForm, setStaffForm] = useState({
    name: '',
    email: '',
    tempPassword: 'Welcome123',
    department: 'Operations',
    role: 'member'
  });
  const [inviteResult, setInviteResult] = useState(null);
  const [modalError, setModalError] = useState('');

  const [showNewGroup, setShowNewGroup] = useState(false);
  const [groupForm, setGroupForm] = useState({ name: '', description: '' });

  const [showSaasModal, setShowSaasModal] = useState(false);
  const [workspacesList, setWorkspacesList] = useState([]);
  const [saasForm, setSaasForm] = useState({
    companyName: '',
    adminName: '',
    adminEmail: '',
    adminPassword: 'Admin123!'
  });
  const [saasSuccess, setSaasSuccess] = useState(null);

  const socketRef = useRef(null);
  const activeChannelRef = useRef(null);
  const callStateRef = useRef(null);
  const bottomRef = useRef(null);
  const fileInputRef = useRef(null);

  activeChannelRef.current = activeChannel;
  callStateRef.current = callState;
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin';
  const isPendingApproval = user && user.status === 'pending';

  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  // Fetch Google Client ID from backend config when on Login page
  useEffect(() => {
    if (token && user) return;
    const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
    fetch(`${cleanUrl}/api/auth/config`)
      .then((r) => r.json())
      .then((cfg) => {
        if (cfg.googleClientId) setGoogleClientId(cfg.googleClientId);
      })
      .catch(() => { });
  }, [token, user, serverUrl]);

  // Render Google Identity Services Button
  useEffect(() => {
    if (token || user || googleSetup || !googleClientId) return;

    let cancelled = false;
    function initGsi() {
      if (cancelled || !window.google?.accounts?.id || !googleBtnRef.current) return;
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: handleGoogleCredentialResponse
      });
      googleBtnRef.current.innerHTML = '';
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        theme: 'filled_black',
        size: 'large',
        shape: 'pill',
        text: 'continue_with',
        width: 340
      });
    }

    if (window.google?.accounts?.id) {
      initGsi();
    } else {
      const timer = setInterval(() => {
        if (window.google?.accounts?.id) {
          clearInterval(timer);
          initGsi();
        }
      }, 250);
      return () => {
        cancelled = true;
        clearInterval(timer);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [token, user, googleSetup, googleClientId]);

  // Attach media streams to video/audio DOM elements whenever callState updates
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
    }
    if (remoteAudioRef.current && remoteStreamRef.current) {
      remoteAudioRef.current.srcObject = remoteStreamRef.current;
    }
  }, [callState, camOff, screenSharing]);

  // Socket.io Connection & Real-Time Events
  useEffect(() => {
    if (!token || !user) return;

    if (user.status === 'approved') {
      loadWorkspace();
    }

    const socket = io(serverUrl, { auth: { token } });
    socketRef.current = socket;

    socket.on('account_status_changed', ({ status }) => {
      if (status === 'approved') {
        refreshUserStatus();
      } else if (status === 'rejected') {
        alert('Aapki join request Admin ne reject kar di hai.');
        handleLogout();
      }
    });

    socket.on('role_changed', () => {
      refreshUserStatus();
    });

    socket.on('pending_users_updated', () => {
      if (isAdmin) refreshPendingUsers();
    });

    socket.on('online_users', (ids) => setOnlineIds(ids));

    socket.on('channel_created', (ch) => {
      setChannels((prev) => (prev.some((c) => c.id === ch.id) ? prev : [ch, ...prev]));
    });

    socket.on('dm_ready', () => refreshChannels());
    socket.on('staff_updated', () => {
      refreshStaff();
      refreshChannels();
    });

    socket.on('new_message', (msg) => {
      const openId = activeChannelRef.current?.id;
      if (Number(openId) === Number(msg.channel_id)) {
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        if (Number(msg.sender_id) !== Number(user.id)) {
          fetch(`${serverUrl}/api/channels/${msg.channel_id}/read`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` }
          }).catch(() => { });
        }
      } else {
        setUnreadMap((prev) => ({ ...prev, [msg.channel_id]: (prev[msg.channel_id] || 0) + 1 }));
      }
      refreshChannels();

      if (Number(msg.sender_id) !== Number(user.id) && document.hidden) {
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification(`OfficeHub • ${msg.sender_name}`, {
            body: msg.msg_type === 'voice' ? 'Voice message' : msg.content || `Shared: ${msg.file_name}`
          });
        }
      }
    });

    socket.on('messages_read', ({ channel_id, reader_id }) => {
      if (Number(reader_id) !== Number(user.id) && Number(activeChannelRef.current?.id) === Number(channel_id)) {
        setMessages((prev) => prev.map((m) => (Number(m.sender_id) === Number(user.id) ? { ...m, status: 'read' } : m)));
      }
    });

    socket.on('message_pinned', ({ id, channel_id, is_pinned }) => {
      if (Number(activeChannelRef.current?.id) === Number(channel_id)) {
        setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, is_pinned } : m)));
      }
    });

    socket.on('message_deleted', ({ id, channel_id }) => {
      if (Number(activeChannelRef.current?.id) === Number(channel_id)) {
        setMessages((prev) => prev.filter((m) => m.id !== id));
      }
    });

    socket.on('user_activity', ({ channel_id, user_name, type }) => {
      if (Number(activeChannelRef.current?.id) === Number(channel_id)) {
        setActivityLabel(type === 'recording' ? `${user_name} recording audio...` : `${user_name} typing...`);
        setTimeout(() => setActivityLabel(''), 2200);
      }
    });

    // --- WEBRTC CALL SIGNALING LISTENERS ---
    socket.on('call:incoming', ({ fromUserId, fromName, callType, offer, channelId }) => {
      if (callStateRef.current) {
        socket.emit('call:reject', { toUserId: fromUserId, reason: 'User is busy on another call' });
        return;
      }
      pendingCandidatesRef.current = [];
      setCallState({
        status: 'incoming',
        peerId: fromUserId,
        peerName: fromName,
        callType,
        offer,
        channelId
      });
    });

    socket.on('call:answered', async ({ answer }) => {
      try {
        if (pcRef.current) {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(answer));
          for (const cand of pendingCandidatesRef.current) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(cand));
          }
          pendingCandidatesRef.current = [];
          setCallState((prev) => (prev ? { ...prev, status: 'connected' } : null));
          startCallTimer();
        }
      } catch (err) {
        console.error('Answer SDP error:', err);
      }
    });

    socket.on('call:ice-candidate', async ({ candidate }) => {
      try {
        if (pcRef.current && pcRef.current.remoteDescription) {
          await pcRef.current.addIceCandidate(new RTCIceCandidate(candidate));
        } else {
          pendingCandidatesRef.current.push(candidate);
        }
      } catch { }
    });

    socket.on('call:rejected', ({ reason }) => {
      alert(reason || 'Call declined');
      cleanupCall();
    });

    socket.on('call:unavailable', ({ reason }) => {
      alert(reason || 'User is offline');
      cleanupCall();
    });

    socket.on('call:ended', () => {
      cleanupCall();
    });

    return () => {
      cleanupCall();
      socket.disconnect();
    };
  }, [token, user?.status, user?.role, serverUrl]);

  // Fetch Messages when Active Chat Changes
  useEffect(() => {
    if (!activeChannel || !token || user?.status !== 'approved') return;
    setUnreadMap((prev) => {
      const next = { ...prev };
      delete next[activeChannel.id];
      return next;
    });

    fetch(`${serverUrl}/api/channels/${activeChannel.id}/messages`, {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then((r) => r.json())
      .then((rows) => Array.isArray(rows) && setMessages(rows))
      .catch(() => { });

    if (viewTab !== 'chat') loadVault(activeChannel.id);
  }, [activeChannel, viewTab]);

  useEffect(() => {
    if (viewTab === 'chat') bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, viewTab]);

  async function refreshUserStatus() {
    try {
      const res = await fetch(`${serverUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok && data.user) {
        if (data.user.status === 'rejected') {
          alert('Aapki join request Admin ne reject kar di hai.');
          handleLogout();
          return;
        }
        localStorage.setItem('oh_token', data.token);
        localStorage.setItem('oh_user', JSON.stringify(data.user));
        setToken(data.token);
        setUser(data.user);
      }
    } catch { }
  }

  async function refreshPendingUsers() {
    try {
      const res = await fetch(`${serverUrl}/api/admin/pending-users`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (Array.isArray(data)) setPendingUsers(data);
    } catch { }
  }

  async function handlePendingDecision(pendingId, action) {
    try {
      const chosenRole = pendingRoleMap[pendingId] || 'member';
      const res = await fetch(`${serverUrl}/api/admin/pending-users/${pendingId}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, role: chosenRole })
      });
      if (res.ok) {
        refreshPendingUsers();
        if (action === 'approve') refreshStaff();
      }
    } catch { }
  }

  async function handleChangeMemberRole(memberId, newRole) {
    setRoleUpdatingId(memberId);
    try {
      const res = await fetch(`${serverUrl}/api/admin/users/${memberId}/role`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ role: newRole })
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Role update nahi ho saka');
      } else {
        setStaff((prev) => prev.map((m) => (Number(m.id) === Number(memberId) ? { ...m, role: data.role } : m)));
        if (activeChannel && Number(activeChannel.is_dm) === 1 && Number(activeChannel.other_user_id) === Number(memberId)) {
          setActiveChannel((prev) => (prev ? { ...prev, other_user_role: data.role } : null));
        }
      }
    } catch {
      alert('Role update error');
    } finally {
      setRoleUpdatingId(null);
    }
  }

  async function refreshChannels() {
    try {
      const res = await fetch(`${serverUrl}/api/channels`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (Array.isArray(data)) {
        setChannels(data);
        if (!activeChannelRef.current && data.length && window.innerWidth > 820) {
          setActiveChannel(data[0]);
        }
      }
    } catch { }
  }

  async function refreshStaff() {
    try {
      const res = await fetch(`${serverUrl}/api/users`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (Array.isArray(data)) setStaff(data);
    } catch { }
  }

  async function loadWorkspace() {
    const tasks = [refreshChannels(), refreshStaff()];
    if (isAdmin) tasks.push(refreshPendingUsers());
    await Promise.all(tasks);
  }

  async function loadVault(channelId) {
    try {
      const res = await fetch(`${serverUrl}/api/channels/${channelId}/vault`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (data.files) setVault(data);
    } catch { }
  }

  function checkMediaSupport() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      alert(
        'Browser security ki wajah se Calls aur Voice Notes sirf HTTPS ya localhost par chalte hain.\n\n' +
        'Local IP par chalane ke liye HTTPS (https://) use karein ya Chrome mein chrome://flags/#unsafely-treat-insecure-origin-as-secure enable karein.'
      );
      return false;
    }
    return true;
  }

  // --- WEBRTC CALL FUNCTIONS ---
  async function createPeerConnection(peerId) {
    let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
    try {
      const cfgRes = await fetch(`${serverUrl}/api/rtc-config`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const cfg = await cfgRes.json();
      if (cfg.iceServers) iceServers = cfg.iceServers;
    } catch { }

    const pc = new RTCPeerConnection({ iceServers });
    const remoteStream = new MediaStream();
    remoteStreamRef.current = remoteStream;

    pc.ontrack = (event) => {
      event.streams[0].getTracks().forEach((track) => remoteStream.addTrack(track));
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
      if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteStream;
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        socketRef.current?.emit('call:ice-candidate', {
          toUserId: peerId,
          candidate: event.candidate
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (['disconnected', 'failed', 'closed'].includes(pc.connectionState)) {
        cleanupCall();
      }
    };

    pcRef.current = pc;
    return pc;
  }

  async function startCall(callType) {
    if (!activeChannel || !Number(activeChannel.is_dm)) {
      return alert('Direct 1-on-1 chat open kar ke Audio ya Video Call button dabayein.');
    }
    if (!checkMediaSupport()) return;

    const peerId = activeChannel.other_user_id;
    const peerName = activeChannel.display_name;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: callType === 'video'
      });
      localStreamRef.current = stream;
      pendingCandidatesRef.current = [];
      setMicMuted(false);
      setCamOff(false);
      setScreenSharing(false);

      const pc = await createPeerConnection(peerId);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      setCallState({
        status: 'outgoing',
        peerId,
        peerName,
        callType,
        channelId: activeChannel.id
      });

      socketRef.current?.emit('call:offer', {
        toUserId: peerId,
        callType,
        offer,
        channelId: activeChannel.id
      });
    } catch (err) {
      alert(
        err?.name === 'NotAllowedError'
          ? 'Browser settings mein Microphone/Camera permission Allow karein.'
          : `Call start nahi ho saki: ${err?.message || 'Mic/Camera access error'}`
      );
      cleanupCall();
    }
  }

  async function acceptIncomingCall() {
    if (!callState || callState.status !== 'incoming') return;
    if (!checkMediaSupport()) {
      rejectIncomingCall();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: callState.callType === 'video'
      });
      localStreamRef.current = stream;
      setMicMuted(false);
      setCamOff(false);

      const pc = await createPeerConnection(callState.peerId);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      await pc.setRemoteDescription(new RTCSessionDescription(callState.offer));
      for (const cand of pendingCandidatesRef.current) {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      }
      pendingCandidatesRef.current = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      socketRef.current?.emit('call:answer', {
        toUserId: callState.peerId,
        answer
      });

      setCallState((prev) => ({ ...prev, status: 'connected' }));
      startCallTimer();
    } catch (err) {
      alert(`Mic/Camera access error: ${err?.message || 'Permission denied'}`);
      rejectIncomingCall();
    }
  }

  function rejectIncomingCall() {
    if (callState) {
      socketRef.current?.emit('call:reject', { toUserId: callState.peerId, reason: 'Call declined' });
    }
    cleanupCall();
  }

  function hangupCall() {
    if (callState) {
      socketRef.current?.emit('call:end', { toUserId: callState.peerId });
      if (callState.channelId && callState.status === 'connected') {
        socketRef.current?.emit('send_message', {
          channel_id: callState.channelId,
          msg_type: 'call_log',
          content: `${callState.callType === 'video' ? 'Video' : 'Voice'} call ended (${formatSeconds(callDuration)})`
        });
      }
    }
    cleanupCall();
  }

  function cleanupCall() {
    clearInterval(callTimerRef.current);
    setCallDuration(0);
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    remoteStreamRef.current = null;
    setCallState(null);
    setScreenSharing(false);
  }

  function startCallTimer() {
    clearInterval(callTimerRef.current);
    setCallDuration(0);
    callTimerRef.current = setInterval(() => setCallDuration((s) => s + 1), 1000);
  }

  function toggleMuteMic() {
    if (!localStreamRef.current) return;
    localStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = micMuted));
    setMicMuted((m) => !m);
  }

  function toggleCamera() {
    if (!localStreamRef.current) return;
    localStreamRef.current.getVideoTracks().forEach((t) => (t.enabled = camOff));
    setCamOff((c) => !c);
  }

  async function toggleScreenShare() {
    if (!pcRef.current || !localStreamRef.current) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      return alert('Screen sharing is mobile browser par supported nahi hai.');
    }
    try {
      if (!screenSharing) {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const screenTrack = displayStream.getVideoTracks()[0];
        const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(screenTrack);
        } else {
          pcRef.current.addTrack(screenTrack, localStreamRef.current);
        }
        if (localVideoRef.current) localVideoRef.current.srcObject = displayStream;
        setScreenSharing(true);
        screenTrack.onended = () => toggleScreenShare();
      } else {
        const camStream = await navigator.mediaDevices.getUserMedia({ video: true });
        const camTrack = camStream.getVideoTracks()[0];
        const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) await sender.replaceTrack(camTrack);
        if (localVideoRef.current) localVideoRef.current.srcObject = localStreamRef.current;
        setScreenSharing(false);
      }
    } catch { }
  }

  // --- VOICE NOTE RECORDING ---
  async function startVoiceRecording() {
    if (!activeChannel) return;
    if (!checkMediaSupport()) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        if (blob.size < 800) return;
        const file = new File([blob], `voice-note-${Date.now()}.webm`, { type: 'audio/webm' });
        await uploadFileToChat(file, 'voice');
      };

      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
      socketRef.current?.emit('activity', { channel_id: activeChannel.id, type: 'recording' });
      recordTimerRef.current = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch (err) {
      alert(
        err?.name === 'NotAllowedError'
          ? 'Browser settings mein Microphone permission Allow karein.'
          : 'Microphone access nahi mil saka (HTTPS check karein).'
      );
    }
  }

  function stopVoiceRecording(cancel = false) {
    clearInterval(recordTimerRef.current);
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      if (cancel) mediaRecorderRef.current.ondataavailable = null;
      mediaRecorderRef.current.stop();
    }
  }

  // --- GOOGLE SIGN-IN & FIRST-TIME NAME SETUP HANDLERS ---
  async function handleGoogleCredentialResponse(response) {
    setAuthError('');
    setAuthLoading(true);
    const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
    localStorage.setItem('oh_server_url', cleanUrl);
    setServerUrl(cleanUrl);

    try {
      const res = await fetch(`${cleanUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: response.credential })
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Google sign-in failed');
      } else if (data.needsSetup) {
        setGoogleSetup(data);
        setSetupName(data.suggestedName || '');
        setSetupDept('General');
      } else {
        localStorage.setItem('oh_token', data.token);
        localStorage.setItem('oh_user', JSON.stringify(data.user));
        setToken(data.token);
        setUser(data.user);
      }
    } catch {
      setAuthError(`Server (${cleanUrl}) se connection nahi ho saka.`);
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleCompleteGoogleSignup(e) {
    e.preventDefault();
    if (!googleSetup) return;
    setAuthError('');
    setAuthLoading(true);
    const cleanUrl = serverUrl.trim().replace(/\/+$/, '');

    try {
      const res = await fetch(`${cleanUrl}/api/auth/google/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          setupToken: googleSetup.setupToken,
          name: setupName.trim(),
          department: setupDept.trim() || 'General'
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Signup complete nahi ho saka');
      } else {
        setGoogleSetup(null);
        localStorage.setItem('oh_token', data.token);
        localStorage.setItem('oh_user', JSON.stringify(data.user));
        setToken(data.token);
        setUser(data.user);
      }
    } catch {
      setAuthError('Server se connection error');
    } finally {
      setAuthLoading(false);
    }
  }

  // --- EMAIL/PASSWORD AUTH & CHAT HANDLERS ---
  async function handleLogin(e) {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);
    const cleanUrl = serverUrl.trim().replace(/\/+$/, '');
    localStorage.setItem('oh_server_url', cleanUrl);
    setServerUrl(cleanUrl);

    try {
      const res = await fetch(`${cleanUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json();
      if (!res.ok) setAuthError(data.error || 'Login failed');
      else {
        localStorage.setItem('oh_token', data.token);
        localStorage.setItem('oh_user', JSON.stringify(data.user));
        setToken(data.token);
        setUser(data.user);
      }
    } catch {
      setAuthError(`Server (${cleanUrl}) se connection nahi ho saka.`);
    } finally {
      setAuthLoading(false);
    }
  }

  function handleLogout() {
    cleanupCall();
    localStorage.removeItem('oh_token');
    localStorage.removeItem('oh_user');
    setToken('');
    setUser(null);
    setActiveChannel(null);
    setGoogleSetup(null);
  }

  async function openDirectChat(memberId) {
    if (Number(memberId) === Number(user.id)) return;
    const res = await fetch(`${serverUrl}/api/channels/dm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ targetUserId: memberId })
    });
    const dm = await res.json();
    if (res.ok) {
      setChannels((prev) => (prev.some((c) => c.id === dm.id) ? prev : [dm, ...prev]));
      setActiveChannel(dm);
      setSideTab('chats');
      setViewTab('chat');
    }
  }

  function handleSendText(e) {
    e.preventDefault();
    if (!text.trim() || !activeChannel) return;
    socketRef.current?.emit('send_message', {
      channel_id: activeChannel.id,
      content: text.trim(),
      msg_type: 'text',
      reply_to_id: replyTo?.id || null
    });
    setText('');
    setReplyTo(null);
  }

  async function uploadFileToChat(file, msgType = 'file') {
    if (!file || !activeChannel) return;
    setUploading(true);
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await fetch(`${serverUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd
      });
      const uploaded = await res.json();
      if (res.ok) {
        socketRef.current?.emit('send_message', {
          channel_id: activeChannel.id,
          content: msgType === 'voice' ? '' : text.trim(),
          msg_type: msgType,
          reply_to_id: replyTo?.id || null,
          ...uploaded
        });
        setText('');
        setReplyTo(null);
      }
    } finally {
      setUploading(false);
    }
  }

  async function handleCreateGroup(e) {
    e.preventDefault();
    setModalError('');
    const res = await fetch(`${serverUrl}/api/channels`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(groupForm)
    });
    const data = await res.json();
    if (!res.ok) return setModalError(data.error || 'Error');
    setGroupForm({ name: '', description: '' });
    setShowNewGroup(false);
    setActiveChannel(data);
  }

  async function handleAddStaff(e) {
    e.preventDefault();
    setModalError('');
    setInviteResult(null);
    const res = await fetch(`${serverUrl}/api/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(staffForm)
    });
    const data = await res.json();
    if (!res.ok) return setModalError(data.error || 'Failed');
    setInviteResult(data);
    setStaffForm({ name: '', email: '', tempPassword: 'Welcome123', department: 'Operations', role: 'member' });
    refreshStaff();
  }

  async function openSaasModal() {
    setShowSaasModal(true);
    setSaasSuccess(null);
    const res = await fetch(`${serverUrl}/api/superadmin/workspaces`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const list = await res.json();
    if (Array.isArray(list)) setWorkspacesList(list);
  }

  async function handleCreateSaasWorkspace(e) {
    e.preventDefault();
    setModalError('');
    const res = await fetch(`${serverUrl}/api/superadmin/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(saasForm)
    });
    const data = await res.json();
    if (!res.ok) return setModalError(data.error || 'Error');
    setSaasSuccess(data);
    setSaasForm({ companyName: '', adminName: '', adminEmail: '', adminPassword: 'Admin123!' });
    openSaasModal();
  }

  function formatSeconds(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function initials(name) {
    return String(name || 'U')
      .split(' ')
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  }

  function fullUrl(u) {
    if (!u) return '#';
    return u.startsWith('http') ? u : `${serverUrl}${u}`;
  }

  function renderLinks(str) {
    if (!str) return null;
    return str.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
      /^https?:\/\//.test(part) ? (
        <a key={i} href={part} target="_blank" rel="noreferrer" style={{ color: '#53bdeb', textDecoration: 'underline' }}>
          {part}
        </a>
      ) : (
        <span key={i}>{part}</span>
      )
    );
  }

  function renderRoleBadge(role) {
    if (role === 'superadmin') {
      return (
        <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 999, background: 'rgba(168, 85, 247, 0.2)', color: '#c084fc' }}>
          SUPERADMIN
        </span>
      );
    }
    if (role === 'admin') {
      return (
        <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 999, background: 'rgba(0, 168, 132, 0.2)', color: '#00a884' }}>
          ADMIN
        </span>
      );
    }
    return null;
  }

  // ==================== SCREEN 1: FIRST-TIME GOOGLE SIGNUP (SET YOUR NAME) ====================
  if (!token && googleSetup) {
    return (
      <div className="wa-login-bg">
        <form className="wa-login-card" onSubmit={handleCompleteGoogleSignup}>
          <div className="wa-pill">FIRST-TIME GOOGLE SIGNUP</div>
          <h2 style={{ fontSize: 22, marginBottom: 6 }}>Complete Your Profile</h2>
          <p style={{ color: '#8696a0', fontSize: 13, marginBottom: 14 }}>
            Google account <b>{googleSetup.email}</b> verify ho gaya hai. Apna Display Name set karein jo office communities mein dikhega:
          </p>

          {authError && (
            <div style={{ background: '#7f1d1d', color: '#fecaca', padding: 10, borderRadius: 8, fontSize: 13, marginBottom: 12 }}>
              {authError}
            </div>
          )}

          <label className="field-label">Your Display Name *</label>
          <input
            className="wa-input"
            type="text"
            required
            placeholder="Apna naam likhein..."
            value={setupName}
            onChange={(e) => setSetupName(e.target.value)}
          />

          <label className="field-label">Department / Team</label>
          <input
            className="wa-input"
            type="text"
            placeholder="e.g. Development, Sales, HR, Operations"
            value={setupDept}
            onChange={(e) => setSetupDept(e.target.value)}
          />

          <div style={{ background: '#182229', border: '1px solid #2a3942', padding: 10, borderRadius: 10, fontSize: 12, color: '#8696a0', marginTop: 14 }}>
            ℹ️ Signup ke baad aapki request <b>Admin Approval</b> ke liye jayegi. Jab tak Admin approve nahi karta, aap communities mein add nahi honge.
          </div>

          <button type="submit" disabled={authLoading} className="btn btn-wa" style={{ width: '100%', marginTop: 16, padding: 12 }}>
            {authLoading ? 'Creating Account...' : 'Create Account & Request Approval'}
          </button>

          <button
            type="button"
            className="btn btn-dark"
            style={{ width: '100%', marginTop: 10 }}
            onClick={() => {
              setGoogleSetup(null);
              setAuthError('');
            }}
          >
            Back to Sign In
          </button>
        </form>
      </div>
    );
  }

  // ==================== SCREEN 2: LOGIN SCREEN (EMAIL + CONTINUE WITH GOOGLE) ====================
  if (!token || !user) {
    return (
      <div className="wa-login-bg">
        <form className="wa-login-card" onSubmit={handleLogin}>
          <div className="wa-pill">OFFICEHUB • WHATSAPP-STYLE WORKSPACE</div>
          <h2 style={{ fontSize: 23, marginBottom: 6 }}>Sign in to OfficeHub</h2>
          <p style={{ color: '#8696a0', fontSize: 13, marginBottom: 16 }}>
            Calls, Voice Notes, Chats, Docs & Links — aik hi jagah
          </p>

          {authError && (
            <div style={{ background: '#7f1d1d', color: '#fecaca', padding: 10, borderRadius: 8, fontSize: 13, marginBottom: 12 }}>
              {authError}
            </div>
          )}

          {googleClientId ? (
            <div style={{ marginBottom: 14 }}>
              <div ref={googleBtnRef} style={{ display: 'flex', justifyContent: 'center', minHeight: 42 }} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '14px 0 4px', color: '#8696a0', fontSize: 12 }}>
                <div style={{ flex: 1, height: 1, background: '#2a3942' }} />
                <span>OR SIGN IN WITH EMAIL</span>
                <div style={{ flex: 1, height: 1, background: '#2a3942' }} />
              </div>
            </div>
          ) : (
            <div style={{ background: '#182229', border: '1px dashed #2a3942', padding: 9, borderRadius: 8, fontSize: 11, color: '#8696a0', marginBottom: 12 }}>
              Google Sign-In ke liye backend <code>.env</code> mein <code>GOOGLE_CLIENT_ID</code> set karein.
            </div>
          )}

          <label className="field-label">Office Email</label>
          <input
            className="wa-input"
            type="email"
            required
            placeholder="admin@office.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />

          <label className="field-label">Password</label>
          <input
            className="wa-input"
            type="password"
            required
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />

          {showServerInput && (
            <>
              <label className="field-label">Internet / Local Server URL</label>
              <input
                className="wa-input"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="https://chat.yourdomain.com"
              />
            </>
          )}

          <button type="submit" disabled={authLoading} className="btn btn-wa" style={{ width: '100%', marginTop: 18, padding: 12 }}>
            {authLoading ? 'Connecting...' : 'Sign In'}
          </button>

          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14, fontSize: 12 }}>
            <button
              type="button"
              onClick={() => {
                setEmail('admin@office.com');
                setPassword('admin123');
              }}
              style={{ background: 'none', border: 'none', color: '#00a884', cursor: 'pointer' }}
            >
              Fill Default Admin
            </button>
            <button
              type="button"
              onClick={() => setShowServerInput((s) => !s)}
              style={{ background: 'none', border: 'none', color: '#8696a0', cursor: 'pointer' }}
            >
              {showServerInput ? 'Hide Server URL' : 'Server URL'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // ==================== SCREEN 3: WAITING FOR ADMIN APPROVAL (PENDING STATE) ====================
  if (isPendingApproval) {
    return (
      <div className="wa-login-bg">
        <div className="wa-login-card" style={{ textAlign: 'center' }}>
          <div className="wa-pill" style={{ background: 'rgba(234, 179, 8, 0.16)', color: '#facc15' }}>
            ⏳ PENDING ADMIN APPROVAL
          </div>
          <div className="avatar-circle" style={{ width: 68, height: 68, fontSize: 24, margin: '8px auto 14px' }}>
            {initials(user.name)}
          </div>
          <h2 style={{ fontSize: 21, marginBottom: 6 }}>Salam, {user.name}!</h2>
          <p style={{ color: '#8696a0', fontSize: 13, lineHeight: 1.5, marginBottom: 16 }}>
            Aapka account (<b>{user.email}</b>) ban gaya hai aur <b>{user.workspace_name}</b> ke Admin ko approval request bhej di gayi hai.
            <br />
            <br />
            Jab tak Admin approve nahi karta, aap kisi bhi community ya chat mein add nahi honge. Jaise hi Admin approve karega, yeh screen automatically khul jayegi.
          </p>

          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="btn btn-wa" style={{ flex: 1 }} onClick={refreshUserStatus}>
              Refresh Status
            </button>
            <button type="button" className="btn btn-dark" onClick={handleLogout}>
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== MAIN WHATSAPP APP (APPROVED MEMBERS & ADMINS) ====================
  const activeIsDm = activeChannel && Number(activeChannel.is_dm) === 1;
  const activePeerOnline = activeIsDm && onlineIds.includes(Number(activeChannel.other_user_id));

  return (
    <div className="wa-app">
      <audio ref={remoteAudioRef} autoPlay />

      {/* LEFT SIDEBAR */}
      <aside className={`wa-sidebar ${activeChannel ? 'hidden-mobile' : ''}`}>
        <div className="wa-side-header">
          <div className="wa-side-brand">
            <div className="avatar-circle">{initials(user.name)}</div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 15, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {user.workspace_name}
              </div>
              <div style={{ fontSize: 11, color: '#8696a0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {user.name}
              </div>
            </div>
          </div>
          <div className="wa-side-actions">
            {isAdmin && (
              <>
                <button
                  className="icon-pill"
                  style={pendingUsers.length ? { background: 'rgba(234, 179, 8, 0.22)', color: '#facc15' } : undefined}
                  title="Pending Google Join Requests"
                  onClick={() => {
                    refreshPendingUsers();
                    setShowApprovalsModal(true);
                  }}
                >
                  Requests {pendingUsers.length > 0 ? `(${pendingUsers.length})` : ''}
                </button>
                <button
                  className="icon-pill"
                  title="Add Staff by Email"
                  onClick={() => {
                    setInviteResult(null);
                    setModalError('');
                    setShowAddStaff(true);
                  }}
                >
                  + User
                </button>
              </>
            )}
            <button className="icon-pill" title="New Group" onClick={() => setShowNewGroup(true)}>
              + Group
            </button>
            <button className="icon-pill" title="Logout" onClick={handleLogout}>
              Exit
            </button>
          </div>
        </div>

        <div className="wa-search-bar">
          <input
            className="wa-input"
            style={{ padding: '8px 12px' }}
            placeholder="Search chats or office contacts..."
            value={sideFilter}
            onChange={(e) => setSideFilter(e.target.value)}
          />
          {user.role === 'superadmin' && (
            <button className="icon-pill" onClick={openSaasModal} title="SaaS Workspaces">
              SaaS
            </button>
          )}
        </div>

        <div className="wa-side-tabs">
          <button className={`wa-side-tab ${sideTab === 'chats' ? 'active' : ''}`} onClick={() => setSideTab('chats')}>
            CHATS ({channels.length})
          </button>
          <button className={`wa-side-tab ${sideTab === 'contacts' ? 'active' : ''}`} onClick={() => setSideTab('contacts')}>
            OFFICE CONTACTS ({staff.length})
          </button>
        </div>

        <div className="wa-chat-list">
          {sideTab === 'chats' &&
            channels
              .filter((c) => {
                const title = Number(c.is_dm) ? c.display_name : c.name;
                return title?.toLowerCase().includes(sideFilter.toLowerCase());
              })
              .map((ch) => {
                const isDm = Number(ch.is_dm) === 1;
                const title = isDm ? ch.display_name : ch.name;
                const peerOnline = isDm && onlineIds.includes(Number(ch.other_user_id));
                const unread = unreadMap[ch.id] || 0;

                return (
                  <div
                    key={ch.id}
                    className={`wa-chat-row ${activeChannel?.id === ch.id ? 'active' : ''}`}
                    onClick={() => {
                      setActiveChannel(ch);
                      setViewTab('chat');
                    }}
                  >
                    <div className={`avatar-circle ${isDm ? '' : 'group'}`}>
                      {initials(title)}
                      {peerOnline && <span className="online-ring" />}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong style={{ fontSize: 15, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {title}
                        </strong>
                        {ch.last_message && (
                          <span style={{ fontSize: 11, color: unread ? '#00a884' : '#8696a0', flexShrink: 0 }}>
                            {new Date(ch.last_message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 3, gap: 6 }}>
                        <span style={{ fontSize: 13, color: '#8696a0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {ch.last_message
                            ? ch.last_message.msg_type === 'voice'
                              ? '🎤 Voice message'
                              : ch.last_message.file_name
                                ? `📎 ${ch.last_message.file_name}`
                                : ch.last_message.content
                            : ch.description || 'Tap to start messaging'}
                        </span>
                        {unread > 0 && <span className="wa-unread-badge">{unread}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}

          {sideTab === 'contacts' &&
            staff
              .filter((m) => m.name.toLowerCase().includes(sideFilter.toLowerCase()) || m.email.toLowerCase().includes(sideFilter.toLowerCase()))
              .map((member) => {
                const online = onlineIds.includes(Number(member.id));
                const isSelf = Number(member.id) === Number(user.id);
                const canChangeRole = isAdmin && !isSelf && member.role !== 'superadmin';

                return (
                  <div key={member.id} className="wa-chat-row" onClick={() => openDirectChat(member.id)}>
                    <div className="avatar-circle">
                      {initials(member.name)}
                      {online && <span className="online-ring" />}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontWeight: 600, fontSize: 15, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {member.name} {isSelf ? '(You)' : ''}
                        </span>
                        {renderRoleBadge(member.role)}
                      </div>
                      <div style={{ fontSize: 12, color: '#8696a0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: 2 }}>
                        {member.department} • {online ? 'Online' : member.email}
                      </div>
                    </div>

                    {/* Admin Role Selector Dropdown in Office Contacts */}
                    {canChangeRole && (
                      <div onClick={(e) => e.stopPropagation()} style={{ flexShrink: 0 }}>
                        <select
                          aria-label={`Role for ${member.name}`}
                          disabled={roleUpdatingId === member.id}
                          value={member.role}
                          onChange={(e) => handleChangeMemberRole(member.id, e.target.value)}
                          style={{
                            background: '#202c33',
                            color: member.role === 'admin' ? '#00a884' : '#e9edef',
                            border: '1px solid #2a3942',
                            borderRadius: 8,
                            padding: '5px 8px',
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: 'pointer'
                          }}
                        >
                          <option value="member">Member</option>
                          <option value="admin">Admin</option>
                        </select>
                      </div>
                    )}
                  </div>
                );
              })}
        </div>
      </aside>

      {/* RIGHT CONVERSATION PANE */}
      <main className="wa-main">
        {!activeChannel ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#8696a0', padding: 24, textAlign: 'center' }}>
            <h2 style={{ color: '#e9edef', marginBottom: 8 }}>OfficeHub Desktop & Web</h2>
            <p style={{ maxWidth: 420, fontSize: 14 }}>
              Left sidebar se koi bhi Office Group ya Team Contact select karein — aap direct Audio/Video Call, Screen Share, Voice Notes, aur Documents bhej sakte hain.
            </p>
          </div>
        ) : (
          <>
            <header className="wa-topbar">
              <div className="wa-peer-info">
                <button className="icon-pill mobile-back-btn" onClick={() => setActiveChannel(null)}>
                  ←
                </button>
                <div className={`avatar-circle ${activeIsDm ? '' : 'group'}`}>
                  {initials(activeIsDm ? activeChannel.display_name : activeChannel.name)}
                  {activePeerOnline && <span className="online-ring" />}
                </div>
                <div className="wa-peer-text">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div className="wa-peer-title">
                      {activeIsDm ? activeChannel.display_name : activeChannel.name}
                    </div>
                    {activeIsDm && renderRoleBadge(activeChannel.other_user_role)}
                  </div>
                  <div className="wa-peer-sub" style={{ color: activityLabel ? '#00a884' : '#8696a0' }}>
                    {activityLabel
                      ? activityLabel
                      : activeIsDm
                        ? activePeerOnline
                          ? 'Online'
                          : activeChannel.other_user_dept || 'Offline'
                        : `${staff.length} office members`}
                  </div>
                </div>
              </div>

              <div className="wa-action-icons">
                {/* Admin Quick Role Switcher in Direct Chat Topbar */}
                {isAdmin &&
                  activeIsDm &&
                  Number(activeChannel.other_user_id) !== Number(user.id) &&
                  activeChannel.other_user_role !== 'superadmin' && (
                    <select
                      title="Change User Role"
                      disabled={roleUpdatingId === activeChannel.other_user_id}
                      value={activeChannel.other_user_role || 'member'}
                      onChange={(e) => handleChangeMemberRole(activeChannel.other_user_id, e.target.value)}
                      style={{
                        background: '#2a3942',
                        color: activeChannel.other_user_role === 'admin' ? '#00a884' : '#e9edef',
                        border: '1px solid #374853',
                        borderRadius: 999,
                        padding: '6px 10px',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      <option value="member">Role: Member</option>
                      <option value="admin">Role: Admin</option>
                    </select>
                  )}

                {activeIsDm && (
                  <>
                    <button className="icon-pill call-btn" onClick={() => startCall('audio')} title="Voice Call">
                      📞 Call
                    </button>
                    <button className="icon-pill call-btn" onClick={() => startCall('video')} title="Video Call + Screen Share">
                      📹 Video
                    </button>
                  </>
                )}

                {[
                  { id: 'chat', label: 'Chat' },
                  { id: 'docs', label: 'Docs' },
                  { id: 'links', label: 'Links' },
                  { id: 'pinned', label: 'Starred' }
                ].map((t) => (
                  <button
                    key={t.id}
                    className={`icon-pill ${viewTab === t.id ? 'active' : ''}`}
                    onClick={() => setViewTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </header>

            {viewTab === 'chat' && (
              <>
                <div className="wa-messages">
                  {messages.map((m) => {
                    if (m.msg_type === 'call_log') {
                      return (
                        <div key={m.id} className="wa-bubble call-log">
                          📞 {m.content} • {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      );
                    }

                    const isMine = Number(m.sender_id) === Number(user.id);
                    return (
                      <div key={m.id} className={`wa-bubble ${isMine ? 'mine' : ''}`}>
                        {!isMine && !activeIsDm && (
                          <div style={{ fontSize: 12, fontWeight: 700, color: '#00a884', marginBottom: 3 }}>
                            {m.sender_name}
                          </div>
                        )}

                        {m.reply_preview && (
                          <div className="wa-reply-quote">
                            <div style={{ fontWeight: 700, color: '#00a884' }}>{m.reply_preview.sender_name}</div>
                            <div style={{ color: '#cbd5e1', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 260 }}>
                              {m.reply_preview.content || m.reply_preview.file_name || 'Voice note'}
                            </div>
                          </div>
                        )}

                        {m.msg_type === 'voice' && m.file_url && (
                          <div style={{ margin: '4px 0' }}>
                            <audio controls src={fullUrl(m.file_url)} className="wa-voice-audio" />
                          </div>
                        )}

                        {m.file_url && m.msg_type !== 'voice' && (
                          <div style={{ marginBottom: 6 }}>
                            {m.file_type?.startsWith('image/') ? (
                              <a href={fullUrl(m.file_url)} target="_blank" rel="noreferrer">
                                <img src={fullUrl(m.file_url)} alt={m.file_name} className="wa-media-img" />
                              </a>
                            ) : m.file_type?.startsWith('video/') ? (
                              <video controls src={fullUrl(m.file_url)} className="wa-media-video" />
                            ) : (
                              <a
                                href={fullUrl(m.file_url)}
                                target="_blank"
                                rel="noreferrer"
                                style={{
                                  display: 'block',
                                  padding: '9px 12px',
                                  background: 'rgba(0,0,0,0.25)',
                                  borderRadius: 8,
                                  color: '#e9edef',
                                  textDecoration: 'none',
                                  fontSize: 13
                                }}
                              >
                                📄 <b>{m.file_name}</b>
                                <div style={{ fontSize: 11, color: '#8696a0', marginTop: 2 }}>
                                  {Math.max(1, Math.round((m.file_size || 0) / 1024))} KB • Tap to download
                                </div>
                              </a>
                            )}
                          </div>
                        )}

                        {m.content && (
                          <div style={{ fontSize: 14, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                            {renderLinks(m.content)}
                          </div>
                        )}

                        <div className="wa-bubble-footer">
                          <button
                            onClick={() => setReplyTo(m)}
                            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: 11 }}
                          >
                            Reply
                          </button>
                          <button
                            onClick={() =>
                              fetch(`${serverUrl}/api/messages/${m.id}/pin`, {
                                method: 'POST',
                                headers: { Authorization: `Bearer ${token}` }
                              })
                            }
                            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: 11 }}
                          >
                            {Number(m.is_pinned) ? '★' : '☆'}
                          </button>
                          {(isMine || isAdmin) && (
                            <button
                              onClick={() =>
                                fetch(`${serverUrl}/api/messages/${m.id}`, {
                                  method: 'DELETE',
                                  headers: { Authorization: `Bearer ${token}` }
                                })
                              }
                              style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: 11 }}
                            >
                              🗑
                            </button>
                          )}
                          <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          {isMine && (
                            <span className={m.status === 'read' ? 'tick-blue' : 'tick-grey'}>
                              {m.status === 'sent' ? '✓' : '✓✓'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  <div ref={bottomRef} />
                </div>

                {replyTo && (
                  <div className="wa-reply-banner">
                    <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <span style={{ color: '#00a884', fontWeight: 700 }}>Replying to {replyTo.sender_name}: </span>
                      <span style={{ color: '#8696a0' }}>{replyTo.content || replyTo.file_name || 'Voice note'}</span>
                    </div>
                    <button
                      onClick={() => setReplyTo(null)}
                      style={{ background: 'none', border: 'none', color: '#8696a0', cursor: 'pointer', fontSize: 16, flexShrink: 0 }}
                    >
                      ✕
                    </button>
                  </div>
                )}

                <form className="wa-composer" onSubmit={handleSendText}>
                  <input
                    type="file"
                    ref={fileInputRef}
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) uploadFileToChat(f, 'file');
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    className="wa-round-btn"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach Document, Photo, or Video"
                  >
                    {uploading ? '⏳' : '📎'}
                  </button>

                  {isRecording ? (
                    <div className="wa-recording-bar">
                      <span style={{ color: '#ff5c7c', fontWeight: 700, fontSize: 13 }}>
                        ● Recording... {formatSeconds(recordSeconds)}
                      </span>
                      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-dark" style={{ padding: '6px 10px', fontSize: 12 }} onClick={() => stopVoiceRecording(true)}>
                          Cancel
                        </button>
                        <button type="button" className="btn btn-wa" style={{ padding: '6px 12px', fontSize: 12 }} onClick={() => stopVoiceRecording(false)}>
                          Send Voice
                        </button>
                      </div>
                    </div>
                  ) : (
                    <input
                      className="wa-input"
                      style={{ borderRadius: 22, padding: '11px 16px' }}
                      placeholder="Type a message, paste link, or share doc..."
                      value={text}
                      onChange={(e) => {
                        setText(e.target.value);
                        socketRef.current?.emit('activity', { channel_id: activeChannel.id, type: 'typing' });
                      }}
                    />
                  )}

                  {text.trim() ? (
                    <button type="submit" className="wa-round-btn send" title="Send Message">
                      ➤
                    </button>
                  ) : !isRecording ? (
                    <button type="button" className="wa-round-btn" onClick={startVoiceRecording} title="Record Voice Note">
                      🎤
                    </button>
                  ) : null}
                </form>
              </>
            )}

            {viewTab === 'docs' && (
              <div className="vault-area">
                <h3 style={{ marginBottom: 14 }}>Shared Documents ({vault.files.length})</h3>
                {vault.files.length === 0 && <p style={{ color: '#8696a0' }}>Abhi tak koi document share nahi hua.</p>}
                {vault.files.map((f) => (
                  <div key={f.id} className="vault-item">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, wordBreak: 'break-word' }}>{f.file_name}</div>
                      <div style={{ fontSize: 12, color: '#8696a0', marginTop: 3 }}>
                        {f.sender_name} • {Math.max(1, Math.round((f.file_size || 0) / 1024))} KB • {new Date(f.created_at).toLocaleString()}
                      </div>
                    </div>
                    <a href={fullUrl(f.file_url)} target="_blank" rel="noreferrer" className="btn btn-wa" style={{ textDecoration: 'none', fontSize: 13 }}>
                      Download
                    </a>
                  </div>
                ))}
              </div>
            )}

            {viewTab === 'links' && (
              <div className="vault-area">
                <h3 style={{ marginBottom: 14 }}>Shared Links ({vault.links.length})</h3>
                {vault.links.length === 0 && <p style={{ color: '#8696a0' }}>Chat mein share kiye gaye links yahan save honge.</p>}
                {vault.links.map((l) => (
                  <div key={l.id} className="vault-item">
                    <div style={{ minWidth: 0 }}>
                      <a href={l.url} target="_blank" rel="noreferrer" style={{ color: '#53bdeb', fontWeight: 600, wordBreak: 'break-all' }}>
                        {l.url}
                      </a>
                      <div style={{ fontSize: 12, color: '#8696a0', marginTop: 3 }}>
                        {l.sender_name} • {new Date(l.created_at).toLocaleString()}
                      </div>
                    </div>
                    <button className="btn btn-dark" style={{ fontSize: 12 }} onClick={() => navigator.clipboard.writeText(l.url)}>
                      Copy
                    </button>
                  </div>
                ))}
              </div>
            )}

            {viewTab === 'pinned' && (
              <div className="vault-area">
                <h3 style={{ marginBottom: 14 }}>Starred Important Messages ({vault.pinned.length})</h3>
                {vault.pinned.length === 0 && <p style={{ color: '#8696a0' }}>Kisi bhi message par ☆ daba kar yahan save karein.</p>}
                {vault.pinned.map((p) => (
                  <div key={p.id} className="vault-item">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12, color: '#00a884', fontWeight: 700 }}>{p.sender_name}</div>
                      <div style={{ marginTop: 4, wordBreak: 'break-word' }}>{p.content || p.file_name}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {/* ==================== CALL OVERLAY ==================== */}
      {callState && (
        <div className="call-overlay">
          <div style={{ textAlign: 'center' }}>
            <div className="wa-pill">
              {callState.callType === 'video' ? 'ENCRYPTED VIDEO CALL' : 'ENCRYPTED VOICE CALL'}
            </div>
            <h2 style={{ fontSize: 22 }}>{callState.peerName}</h2>
            <p style={{ color: '#8696a0', marginTop: 4 }}>
              {callState.status === 'outgoing'
                ? 'Ringing...'
                : callState.status === 'incoming'
                  ? `Incoming ${callState.callType} call...`
                  : formatSeconds(callDuration)}
            </p>
          </div>

          <div className="video-stage">
            {callState.callType === 'video' || screenSharing ? (
              <>
                <video ref={remoteVideoRef} autoPlay playsInline className="remote-video" />
                <video ref={localVideoRef} autoPlay playsInline muted className="local-pip-video" />
              </>
            ) : (
              <div className="avatar-circle" style={{ width: 110, height: 110, fontSize: 36 }}>
                {initials(callState.peerName)}
              </div>
            )}
          </div>

          {callState.status === 'incoming' ? (
            <div className="call-controls">
              <button className="btn btn-wa" style={{ padding: '14px 28px', borderRadius: 999 }} onClick={acceptIncomingCall}>
                ✓ Accept Call
              </button>
              <button className="btn btn-danger" style={{ padding: '14px 28px', borderRadius: 999 }} onClick={rejectIncomingCall}>
                ✕ Decline
              </button>
            </div>
          ) : (
            <div className="call-controls">
              <button className={`call-ctrl-btn ${micMuted ? 'active' : ''}`} onClick={toggleMuteMic}>
                {micMuted ? '🔇 Unmute' : '🎙 Mute'}
              </button>
              {callState.callType === 'video' && (
                <button className={`call-ctrl-btn ${camOff ? 'active' : ''}`} onClick={toggleCamera}>
                  {camOff ? '📷 Camera On' : '🚫 Camera Off'}
                </button>
              )}
              <button className={`call-ctrl-btn ${screenSharing ? 'active' : ''}`} onClick={toggleScreenShare}>
                {screenSharing ? '🖥 Stop Share' : '🖥 Share Screen'}
              </button>
              <button className="call-ctrl-btn hangup" onClick={hangupCall}>
                End Call
              </button>
            </div>
          )}
        </div>
      )}

      {/* ==================== MODAL: ADMIN PENDING APPROVALS ==================== */}
      {showApprovalsModal && (
        <div className="modal-mask">
          <div className="modal-panel" style={{ maxWidth: 480 }}>
            <h3 style={{ marginBottom: 6 }}>Pending Join Requests ({pendingUsers.length})</h3>
            <p style={{ fontSize: 12, color: '#8696a0', marginBottom: 14 }}>
              Approve karne se pehle aap member ka role (Member ya Admin) bhi select kar sakte hain.
            </p>

            {pendingUsers.length === 0 ? (
              <div style={{ padding: 16, background: '#202c33', borderRadius: 10, fontSize: 13, color: '#8696a0', textAlign: 'center' }}>
                Koi pending request nahi hai.
              </div>
            ) : (
              pendingUsers.map((p) => (
                <div
                  key={p.id}
                  style={{
                    background: '#202c33',
                    border: '1px solid #2a3942',
                    borderRadius: 12,
                    padding: 12,
                    marginBottom: 10
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                    <div className="avatar-circle">{initials(p.name)}</div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{p.name}</div>
                      <div style={{ fontSize: 12, color: '#8696a0', wordBreak: 'break-all' }}>{p.email}</div>
                      <div style={{ fontSize: 11, color: '#00a884', marginTop: 2 }}>Department: {p.department}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <select
                      value={pendingRoleMap[p.id] || 'member'}
                      onChange={(e) => setPendingRoleMap((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      style={{
                        background: '#111b21',
                        color: '#e9edef',
                        border: '1px solid #2a3942',
                        borderRadius: 8,
                        padding: '8px 10px',
                        fontSize: 12,
                        fontWeight: 600
                      }}
                    >
                      <option value="member">Role: Member</option>
                      <option value="admin">Role: Admin</option>
                    </select>
                    <button
                      type="button"
                      className="btn btn-wa"
                      style={{ flex: 1, padding: '8px 12px', fontSize: 13 }}
                      onClick={() => handlePendingDecision(p.id, 'approve')}
                    >
                      ✓ Approve
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      style={{ padding: '8px 12px', fontSize: 13 }}
                      onClick={() => handlePendingDecision(p.id, 'reject')}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))
            )}

            <button type="button" className="btn btn-dark" style={{ width: '100%', marginTop: 12 }} onClick={() => setShowApprovalsModal(false)}>
              Close
            </button>
          </div>
        </div>
      )}

      {/* ==================== MODAL: ADD STAFF BY EMAIL ==================== */}
      {showAddStaff && (
        <div className="modal-mask">
          <form className="modal-panel" onSubmit={handleAddStaff}>
            <h3 style={{ marginBottom: 6 }}>Add Office Member by Email</h3>
            {modalError && <div style={{ background: '#7f1d1d', padding: 8, borderRadius: 8, fontSize: 13, marginBottom: 10 }}>{modalError}</div>}
            {inviteResult && (
              <div style={{ background: '#202c33', border: '1px solid #00a884', padding: 12, borderRadius: 10, marginBottom: 12, fontSize: 12 }}>
                <div style={{ color: '#00a884', fontWeight: 700 }}>✓ Staff Account Ready!</div>
                <div>Email: <b>{inviteResult.email}</b> | Password: <b>{inviteResult.tempPassword}</b></div>
                <button
                  type="button"
                  className="btn btn-dark"
                  style={{ marginTop: 8, padding: '5px 10px', fontSize: 11 }}
                  onClick={() =>
                    navigator.clipboard.writeText(
                      `OfficeHub Login\nApp: ${window.location.origin}\nEmail: ${inviteResult.email}\nPassword: ${inviteResult.tempPassword}`
                    )
                  }
                >
                  Copy Login Details
                </button>
              </div>
            )}
            <label className="field-label">Full Name</label>
            <input className="wa-input" required value={staffForm.name} onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })} />
            <label className="field-label">Email Address</label>
            <input className="wa-input" type="email" required value={staffForm.email} onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })} />
            <div className="modal-row-2">
              <div style={{ flex: 1 }}>
                <label className="field-label">Department</label>
                <input className="wa-input" value={staffForm.department} onChange={(e) => setStaffForm({ ...staffForm, department: e.target.value })} />
              </div>
              <div style={{ flex: 1 }}>
                <label className="field-label">Role</label>
                <select className="wa-input" value={staffForm.role} onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value })}>
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>
            <label className="field-label">Temporary Password</label>
            <input className="wa-input" required value={staffForm.tempPassword} onChange={(e) => setStaffForm({ ...staffForm, tempPassword: e.target.value })} />
            <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
              <button type="submit" className="btn btn-wa" style={{ flex: 1 }}>Create Account</button>
              <button type="button" className="btn btn-dark" onClick={() => setShowAddStaff(false)}>Close</button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: NEW GROUP ==================== */}
      {showNewGroup && (
        <div className="modal-mask">
          <form className="modal-panel" onSubmit={handleCreateGroup}>
            <h3 style={{ marginBottom: 8 }}>Create New Office Group</h3>
            {modalError && <div style={{ background: '#7f1d1d', padding: 8, borderRadius: 8, fontSize: 13 }}>{modalError}</div>}
            <label className="field-label">Group Name</label>
            <input className="wa-input" required placeholder="e.g. Sales & Marketing Team" value={groupForm.name} onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })} />
            <label className="field-label">Description</label>
            <input className="wa-input" placeholder="Group purpose" value={groupForm.description} onChange={(e) => setGroupForm({ ...groupForm, description: e.target.value })} />
            <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
              <button type="submit" className="btn btn-wa" style={{ flex: 1 }}>Create Group</button>
              <button type="button" className="btn btn-dark" onClick={() => setShowNewGroup(false)}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: SAAS CLIENT WORKSPACES ==================== */}
      {showSaasModal && (
        <div className="modal-mask">
          <div className="modal-panel" style={{ maxWidth: 500 }}>
            <h3 style={{ marginBottom: 6 }}>SaaS Client Workspaces</h3>
            <p style={{ fontSize: 12, color: '#8696a0', marginBottom: 12 }}>
              Doosri companies ko sell karne ke liye yahan se unka alag isolated OfficeHub bana kar dein.
            </p>
            {saasSuccess && (
              <div style={{ background: '#202c33', border: '1px solid #00a884', padding: 10, borderRadius: 8, fontSize: 12, marginBottom: 12 }}>
                ✓ Created <b>{saasSuccess.companyName}</b> — Admin: {saasSuccess.adminEmail} / {saasSuccess.adminPassword}
              </div>
            )}
            <form onSubmit={handleCreateSaasWorkspace}>
              <label className="field-label">Client Company Name</label>
              <input className="wa-input" required value={saasForm.companyName} onChange={(e) => setSaasForm({ ...saasForm, companyName: e.target.value })} />
              <label className="field-label">Client Admin Name</label>
              <input className="wa-input" required value={saasForm.adminName} onChange={(e) => setSaasForm({ ...saasForm, adminName: e.target.value })} />
              <label className="field-label">Client Admin Email</label>
              <input className="wa-input" type="email" required value={saasForm.adminEmail} onChange={(e) => setSaasForm({ ...saasForm, adminEmail: e.target.value })} />
              <label className="field-label">Initial Password</label>
              <input className="wa-input" required value={saasForm.adminPassword} onChange={(e) => setSaasForm({ ...saasForm, adminPassword: e.target.value })} />
              <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
                <button type="submit" className="btn btn-wa" style={{ flex: 1 }}>+ Provision Workspace</button>
                <button type="button" className="btn btn-dark" onClick={() => setShowSaasModal(false)}>Close</button>
              </div>
            </form>
            <div style={{ marginTop: 16 }}>
              {workspacesList.map((w) => (
                <div key={w.id} style={{ padding: '8px 10px', background: '#202c33', borderRadius: 8, marginBottom: 6, fontSize: 13, display: 'flex', justifyContent: 'space-between' }}>
                  <b>{w.name}</b>
                  <span style={{ color: '#00a884' }}>{w.user_count} users</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
