import { User } from '@/types';
import { db } from './firebase';
import { 
  collection, 
  doc, 
  getDoc, 
  getDocs, 
  setDoc, 
  updateDoc, 
  query, 
  where 
} from 'firebase/firestore';

const USERS_COLLECTION = 'users';
const CURRENT_USER_KEY = 'payment_app_current_user';

interface LegacyUser {
  id: string;
  email: string;
  name: string;
  phone?: string;
  coinBalance?: number;
  cashBalance?: number;
  createdAt?: string;
}

export const authService = {
  // Get all users from Firestore
  async getUsers(): Promise<User[]> {
    try {
      const usersRef = collection(db, USERS_COLLECTION);
      const snapshot = await getDocs(usersRef);
      return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as User));
    } catch (error) {
      console.error('Error getting users:', error);
      return [];
    }
  },

  // Save user to Firestore
  async saveUser(user: User): Promise<void> {
    try {
      const userRef = doc(db, USERS_COLLECTION, user.id);
      await setDoc(userRef, user);
    } catch (error) {
      console.error('Error saving user:', error);
      throw error;
    }
  },

  // Migrate user to new format if needed
  migrateUser(user: LegacyUser): User {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      coinBalance: user.coinBalance || 1000,
      cashBalance: user.cashBalance !== undefined ? user.cashBalance : 100,
      createdAt: user.createdAt || new Date().toISOString()
    };
  },

  // Register new user
  async register(email: string, name: string, phone?: string): Promise<User> {
    try {
      // Check if user already exists
      const usersRef = collection(db, USERS_COLLECTION);
      const q = query(usersRef, where('email', '==', email));
      const snapshot = await getDocs(q);
      
      if (!snapshot.empty) {
        throw new Error('User already exists with this email');
      }

      const newUser: User = {
        id: Date.now().toString(),
        email,
        name,
        coinBalance: 1000,
        cashBalance: 100,
        createdAt: new Date().toISOString()
      };

      await this.saveUser(newUser);
      this.setCurrentUser(newUser);
      
      return newUser;
    } catch (error) {
      console.error('Error registering user:', error);
      throw error;
    }
  },

  // Login user
  async login(email: string): Promise<User> {
    try {
      const usersRef = collection(db, USERS_COLLECTION);
      const q = query(usersRef, where('email', '==', email));
      const snapshot = await getDocs(q);
      
      if (snapshot.empty) {
        throw new Error('User not found');
      }

      const userData = snapshot.docs[0].data() as User;
      const user = this.migrateUser(userData);
      
      // Update the user in Firestore if migration occurred
      if (user.cashBalance !== userData.cashBalance) {
        await this.saveUser(user);
      }

      this.setCurrentUser(user);
      return user;
    } catch (error) {
      console.error('Error logging in:', error);
      throw error;
    }
  },

  // Set current user in localStorage (for session management)
  setCurrentUser(user: User): void {
    localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(user));
  },

  // Get current user from localStorage
  getCurrentUser(): User | null {
    const userData = localStorage.getItem(CURRENT_USER_KEY);
    if (!userData) return null;
    
    const user = JSON.parse(userData);
    return this.migrateUser(user);
  },

  // Logout
  logout(): void {
    localStorage.removeItem(CURRENT_USER_KEY);
  },

  // Update user balance
  async updateUserBalance(userId: string, newCoinBalance: number, newCashBalance?: number): Promise<void> {
    try {
      const userRef = doc(db, USERS_COLLECTION, userId);
      const userDoc = await getDoc(userRef);
      
      if (userDoc.exists()) {
        const updateData: Record<string, number> = { coinBalance: newCoinBalance };
        if (newCashBalance !== undefined) {
          updateData.cashBalance = newCashBalance;
        }
        
        await updateDoc(userRef, updateData);
        
        // Update current user if it's the same user
        const currentUser = this.getCurrentUser();
        if (currentUser && currentUser.id === userId) {
          currentUser.coinBalance = newCoinBalance;
          if (newCashBalance !== undefined) {
            currentUser.cashBalance = newCashBalance;
          }
          this.setCurrentUser(currentUser);
        }
      }
    } catch (error) {
      console.error('Error updating user balance:', error);
      throw error;
    }
  },

  // Get user by email
  async getUserByEmail(email: string): Promise<User | null> {
    try {
      const usersRef = collection(db, USERS_COLLECTION);
      const q = query(usersRef, where('email', '==', email));
      const snapshot = await getDocs(q);
      
      if (snapshot.empty) {
        return null;
      }

      const userData = snapshot.docs[0].data() as User;
      return this.migrateUser(userData);
    } catch (error) {
      console.error('Error getting user by email:', error);
      return null;
    }
  }
};