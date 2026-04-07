import { Component } from '@angular/core';
import { RobotDashboard } from './components/robot-dashboard/robot-dashboard';

@Component({
  selector: 'app-root',
  imports: [RobotDashboard],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
}
