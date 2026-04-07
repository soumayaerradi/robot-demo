import { ComponentFixture, TestBed } from '@angular/core/testing';

import { RobotDashboard } from './robot-dashboard';

describe('RobotDashboard', () => {
  let component: RobotDashboard;
  let fixture: ComponentFixture<RobotDashboard>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RobotDashboard]
    })
    .compileComponents();

    fixture = TestBed.createComponent(RobotDashboard);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
