import { useEffect, useState } from 'react';
import {
  getSMSGatewaySettings,
  updateSMSGatewaySettings,
} from '../../../services/api/admin/adminSettingsService';

interface SmsGateway {
  id: string;
  name: string;
  fields: {
    [key: string]: string;
  };
  status: 'Active' | 'InActive';
}

export default function AdminSmsGateway() {
  const [gateways, setGateways] = useState<SmsGateway[]>([
    {
      id: 'smsindiahub',
      name: 'SMS India HUB',
      fields: {
        username: '',
        apiKey: '',
        senderId: '',
        dltTemplateId: '',
      },
      status: 'InActive',
    },
  ]);

  const handleFieldChange = (gatewayId: string, fieldName: string, value: string) => {
    setGateways((prev) =>
      prev.map((gateway) =>
        gateway.id === gatewayId
          ? {
            ...gateway,
            fields: {
              ...gateway.fields,
              [fieldName]: value,
            },
          }
          : gateway
      )
    );
  };

  const handleStatusChange = (gatewayId: string, status: 'Active' | 'InActive') => {
    setGateways((prev) =>
      prev.map((gateway) => (gateway.id === gatewayId ? { ...gateway, status } : gateway))
    );
  };

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Load what OTPs are sent with right now (the API key comes back masked)
  useEffect(() => {
    getSMSGatewaySettings()
      .then((res) => {
        const d: any = res?.data;
        if (!d) return;
        setGateways((prev) =>
          prev.map((g) =>
            g.id === 'smsindiahub'
              ? {
                ...g,
                fields: {
                  username: d.username || '',
                  apiKey: d.apiKey || '',
                  senderId: d.senderId || '',
                  dltTemplateId: d.dltTemplateId || '',
                },
                status: d.enabled ? 'Active' : 'InActive',
              }
              : g
          )
        );
      })
      .catch((err) => console.error('Could not load SMS gateway settings:', err))
      .finally(() => setLoading(false));
  }, []);

  const handleUpdate = async (gatewayId: string) => {
    const gateway = gateways.find((g) => g.id === gatewayId);
    if (!gateway) return;
    try {
      setSaving(true);
      const res: any = await updateSMSGatewaySettings({
        smsGateway: {
          provider: 'SMS India Hub',
          username: gateway.fields.username,
          apiKey: gateway.fields.apiKey,
          senderId: gateway.fields.senderId,
          dltTemplateId: gateway.fields.dltTemplateId,
          enabled: gateway.status === 'Active',
        },
      } as any);
      if (res?.success === false) throw new Error(res?.message);
      if (res?.data?.apiKey) handleFieldChange(gatewayId, 'apiKey', res.data.apiKey);
      alert(`${gateway.name} configuration updated successfully!`);
    } catch (err: any) {
      alert(
        'Failed to update SMS gateway: ' +
        (err?.response?.data?.message || err?.message || 'Please try again.')
      );
    } finally {
      setSaving(false);
    }
  };

  const getFieldLabel = (fieldName: string): string => {
    const labelMap: { [key: string]: string } = {
      accountSid: 'AccountSid',
      authToken: 'Auth Token',
      twilioNumber: 'TwilioNumber',
      message: 'Message',
      vonageApiKey: 'VonageApiKey',
      vonageApiSecret: 'VonageApiSecret',
      smsSenderId: 'SmsSenderId',
      messageText: 'Message Text',
      apiKey: 'API Key',
      otpTemplateName: 'Otp Template Name',
      otpTemplateId: 'OtpTemplateId',
      authKey: 'AuthKey',
      senderId: 'Sender ID',
      messageId: 'Message Id',
      username: 'Username',
      dltTemplateId: 'DLT Template ID',
    };
    return labelMap[fieldName] || fieldName;
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="bg-white px-4 sm:px-6 py-4 border-b border-neutral-200">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-neutral-900">SMS Gateway</h1>
          </div>
          <div className="text-sm text-neutral-600">
            <span className="text-[var(--primary-color)]">Home</span> / <span className="text-neutral-900">SMS Gateway</span>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-neutral-50">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          {gateways.map((gateway) => (
            <div key={gateway.id} className="bg-white rounded-lg shadow-sm border border-neutral-200 overflow-hidden">
              {/* Header */}
              <div className="bg-[var(--primary-color)] px-4 sm:px-6 py-3">
                <h2 className="text-white text-lg font-semibold">{gateway.name}</h2>
              </div>
              {loading && (
                <div className="px-4 sm:px-6 pt-4 text-sm text-neutral-500">Loading current settings…</div>
              )}

              {/* Content */}
              <div className="p-4 sm:p-6 space-y-4">
                {/* Fields */}
                {Object.entries(gateway.fields).map(([fieldName, fieldValue]) => (
                  <div key={fieldName}>
                    <label className="block text-sm font-bold text-neutral-800 mb-2">
                      {getFieldLabel(fieldName)}
                    </label>
                    <input
                      type={fieldName.includes('Token') || fieldName.includes('Secret') || fieldName.includes('authKey') || fieldName.includes('apiKey') ? 'password' : 'text'}
                      value={fieldValue}
                      onChange={(e) => handleFieldChange(gateway.id, fieldName, e.target.value)}
                      className="w-full px-4 py-2.5 border border-neutral-300 rounded text-sm bg-neutral-50 text-neutral-700 focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)] focus:border-[var(--primary-color)]"
                      placeholder={fieldValue === '' ? `Enter ${getFieldLabel(fieldName)}` : ''}
                    />
                  </div>
                ))}

                {/* Status */}
                <div>
                  <label className="block text-sm font-bold text-neutral-800 mb-2">Status</label>
                  <select
                    value={gateway.status}
                    onChange={(e) => handleStatusChange(gateway.id, e.target.value as 'Active' | 'InActive')}
                    className="w-full px-4 py-2.5 border border-neutral-300 rounded text-sm bg-white text-neutral-700 focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)] focus:border-[var(--primary-color)]"
                  >
                    <option value="Active">Active</option>
                    <option value="InActive">InActive</option>
                  </select>
                </div>

                <p className="text-xs text-neutral-500">
                  OTPs are sent with these details when Status is Active. When InActive, the server's
                  own settings file is used. The API Key is shown masked; leave it as is to keep it.
                </p>

                {/* Update Button */}
                <div className="pt-2">
                  <button
                    onClick={() => handleUpdate(gateway.id)}
                    disabled={saving || loading}
                    className="w-full disabled:opacity-60 bg-[var(--primary-color)] hover:bg-[var(--primary-dark)] text-white px-4 py-2.5 rounded font-medium transition-colors"
                  >
                    {saving ? 'Saving…' : 'Update SMS Gateway'}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

