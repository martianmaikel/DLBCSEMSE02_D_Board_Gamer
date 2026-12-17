import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import Ionicons from '@expo/vector-icons/Ionicons';

//Screens
import HomeScreen from './screens/HomeScreen';
import OverviewScreen from './screens/OverviewScreen';
import GroupsScreen from './screens/GroupsScreen';
import VotingScreen from './screens/VotingScreen';
import StatisticsScreen from './screens/StatisticsScreen';
import ProfileScreen from './screens/ProfileScreen';

// Navigationstypen
type RootStackParamList = {
  Startseite: undefined;
  Hauptmenü: undefined;
};

type TabParamList = {
  Übersicht: undefined;
  Gruppen: undefined;
  Abstimmung: undefined;
  Statistik: undefined;
  Profil: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

//Hauptnavigation mit Tabs
function MainTabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#D4AF37',
        tabBarInactiveTintColor: '#D8CBB2',
        tabBarStyle: {
          backgroundColor: '#344B5E',
          borderTopColor: '#D8BB2',
          height: 65,
          paddingBottom: 8,
          paddingTop: 6,
        },
      }}
    >
      <Tab.Screen
        name="Übersicht"
        component={OverviewScreen}
        options={{
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="calendar-outline" color={color} size={size} />
          ),
        }}
      />
      <Tab.Screen
        name="Gruppen"
        component={GroupsScreen}
        options={{
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="people-outline" color={color} size={size} />
          ),
        }}
      />
      <Tab.Screen
        name="Abstimmung"
        component={VotingScreen}
        options={{
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="checkbox-outline" color={color} size={size} />
          ),
        }}
      />
      <Tab.Screen
        name="Statistik"
        component={StatisticsScreen}
        options={{
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="stats-chart-outline" color={color} size={size} />
          ),
        }}
      />
      <Tab.Screen
        name="Profil"
        component={ProfileScreen}
        options={{
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="person-outline" color={color} size={size} />
          ),
        }}
      />
    </Tab.Navigator>
  );
}

export default function App() {
  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName='Startseite'
        screenOptions={{ headerShown: false }}
      >
        <Stack.Screen name="Startseite" component={HomeScreen} />
        <Stack.Screen name="Hauptmenü" component={MainTabs} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
