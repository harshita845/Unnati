import api, { setAuthToken, removeAuthToken } from '../config';
import { setModuleUserData, detectModuleFromPath } from '../../../utils/moduleAuth';

export interface SendOTPResponse {
  success: boolean;
  message: string;
}

export interface VerifyOTPResponse {
  success: boolean;
  message: string;
  data: {
    token: string;
    user: {
      id: string;
      firstName: string;
      lastName: string;
      mobile: string;
      email: string;
      role: string;
    };
  };
}

export interface RegisterData {
  firstName: string;
  lastName: string;
  mobile: string;
  email: string;
  password: string;
  role?: string;
}

export interface RegisterResponse {
  success: boolean;
  message: string;
  data: {
    token: string;
    user: {
      id: string;
      firstName: string;
      lastName: string;
      mobile: string;
      email: string;
      role: string;
    };
  };
}

/**
 * Admin login with email + password
 */
export const login = async (email: string, password: string): Promise<VerifyOTPResponse> => {
  const response = await api.post<VerifyOTPResponse>('/auth/admin/login', { email, password });

  if (response.data.success && response.data.data.token) {
    const module = detectModuleFromPath();
    setAuthToken(response.data.data.token);
    const userData = {
      ...response.data.data.user,
      userType: 'Admin' as const
    };
    setModuleUserData(userData, module);
  }

  return response.data;
};

/**
 * Logout admin
 */
export const logout = (): void => {
  removeAuthToken();
};

export interface AdminProfileResponse {
  success: boolean;
  message?: string;
  data: {
    _id: string;
    name: string;
    email: string;
    mobile: string;
    profileImage?: string;
    role: string;
  };
}

/**
 * Get admin profile
 */
export const getAdminProfile = async (): Promise<AdminProfileResponse> => {
  const response = await api.get<AdminProfileResponse>('/auth/admin/profile');
  return response.data;
};

/**
 * Update admin profile
 */
export const updateAdminProfile = async (data: {
  name?: string;
  mobile?: string;
  profileImage?: string;
  currentPassword?: string;
  newPassword?: string;
}): Promise<AdminProfileResponse> => {
  const response = await api.put<AdminProfileResponse>('/auth/admin/profile', data);
  return response.data;
};
