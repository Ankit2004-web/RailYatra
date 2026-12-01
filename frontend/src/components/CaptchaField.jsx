import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { loadCaptcha } from '../api/captcha';

export default function CaptchaField({ onChange, refreshKey = 0 }) {
  const [challenge, setChallenge] = useState(null);
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);

  const refresh = async () => {
    const id = requestId.current + 1;
    requestId.current = id;
    setLoading(true);
    try {
      const data = await loadCaptcha();
      if (requestId.current !== id) return;
      setChallenge(data);
      setAnswer('');
      onChange({ captchaId: data.captchaId, captchaAnswer: '' });
    } catch {
      if (requestId.current !== id) return;
      setChallenge(null);
      onChange({ captchaId: '', captchaAnswer: '' });
    } finally {
      if (requestId.current === id) setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    return () => {
      requestId.current += 1;
    };
  }, [refreshKey]);

  return (
    <div className="field captcha-field">
      <label htmlFor="captcha-answer">CAPTCHA</label>
      <div className="captcha-challenge">
        {challenge?.image ? (
          <img
            src={challenge.image}
            alt="CAPTCHA characters"
            className="captcha-image"
          />
        ) : (
          <span className="captcha-question">{loading ? 'Loading CAPTCHA…' : 'Could not load CAPTCHA'}</span>
        )}
        <button
          type="button"
          className="captcha-refresh"
          onClick={refresh}
          aria-label="Refresh CAPTCHA"
        >
          <RefreshCw size={16} aria-hidden="true" />
        </button>
      </div>
      <input
        id="captcha-answer"
        className="input"
        value={answer}
        onChange={(e) => {
          const value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
          setAnswer(value);
          onChange({ captchaId: challenge?.captchaId, captchaAnswer: value });
        }}
        placeholder="Enter the 5 characters shown"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck="false"
        maxLength={5}
        required
      />
    </div>
  );
}
